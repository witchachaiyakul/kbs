import { KBS_CONFIG } from "./config.js";
import { 
  getCommitteeByLineId, 
  getUnregisteredCommittees, 
  registerCommitteeLineId, 
  insertAuditLog 
} from "./firestore.js?v=01122026-v1";

// ============================================================================
// ⚙️ DEV MODE CONFIGURATION (ตั้งเป็น false เมื่อต้องการ Deploy ขึ้นเว็บจริง)
// ============================================================================
const IS_DEV_MODE = true;
const DEV_LINE_USER_ID = "Uee9e25daa4093ff804637d5c55c6be03";

const STORAGE_KEY = "kbs_user_session";
let pendingLineProfile = null;

document.addEventListener("DOMContentLoaded", async () => {
  // --------------------------------------------------------------------------
  // 🔓 0. DEV MODE: ข้าม LINE Login แล้วดึงข้อมูลจาก Firestore ทันที
  // --------------------------------------------------------------------------
  if (IS_DEV_MODE) {
    console.warn(`⚠️ [KBS Portal] DEV MODE: กำลังดึงข้อมูลจาก Firestore ด้วย LINE ID: ${DEV_LINE_USER_ID}`);
    showView("loading-view");

    try {
      const committeeData = await getCommitteeByLineId(DEV_LINE_USER_ID);

      if (committeeData) {
        const pictureUrl = committeeData.picture || committeeData.pictureUrl || "https://cdn-icons-png.flaticon.com/512/149/149071.png";
        createSessionAndProceed(committeeData, pictureUrl);
      } else {
        // กรณีไม่พบในระบบ หรือ status ยังไม่เป็น "done" -> จำลองเปิดหน้าลงทะเบียน
        pendingLineProfile = {
          userId: DEV_LINE_USER_ID,
          displayName: "ผู้ใช้งานทดสอบ (Dev Mode)",
          pictureUrl: "https://cdn-icons-png.flaticon.com/512/149/149071.png"
        };
        await openRegistrationView(pendingLineProfile);
      }
    } catch (err) {
      alert("Dev Mode ดึงข้อมูลจาก Firestore ไม่สำเร็จ: " + err.message);
      showView("login-view");
    }
    return;
  }

  // --------------------------------------------------------------------------
  // 🔒 โหมดใช้งานจริง (Production)
  // --------------------------------------------------------------------------
  const urlParams = new URLSearchParams(window.location.search);
  const code = urlParams.get("code");

  // 1. กรณีเพิ่งกลับมาจาก LINE Login
  if (code) {
    window.history.replaceState({}, document.title, window.location.pathname);
    await processLineCallback(code);
    return;
  }

  // 2. ตรวจสอบ Session เดิมในเครื่อง
  const rawSession = localStorage.getItem(STORAGE_KEY);
  if (rawSession) {
    const session = JSON.parse(rawSession);
    if (!session.expiresAt || Date.now() < session.expiresAt) {
      handleRedirectOrRender(session);
      return;
    }
    localStorage.removeItem(STORAGE_KEY);
  }

  // 3. แสดงหน้า Login
  showView("login-view");
  document.getElementById("btn-line-login").addEventListener("click", startLineLogin);
});

let cachedUnregisteredList = [];

function startLineLogin() {
  const returnUrl = new URLSearchParams(window.location.search).get("redirect");
  if (returnUrl) sessionStorage.setItem("kbs_return_url", returnUrl);

  const state = Math.random().toString(36).substring(2);
  const lineAuthUrl = `https://access.line.me/oauth2/v2.1/authorize?response_type=code&client_id=${KBS_CONFIG.LINE_CHANNEL_ID}&redirect_uri=${encodeURIComponent(KBS_CONFIG.REDIRECT_URI)}&state=${state}&scope=profile%20openid`;
  window.location.href = lineAuthUrl;
}

async function processLineCallback(code) {
  showView("loading-view");
  try {
    // 1. แลก Access Token กับ LINE
    const tokenParams = new URLSearchParams();
    tokenParams.append("grant_type", "authorization_code");
    tokenParams.append("code", code);
    tokenParams.append("redirect_uri", KBS_CONFIG.REDIRECT_URI);
    tokenParams.append("client_id", KBS_CONFIG.LINE_CHANNEL_ID);
    tokenParams.append("client_secret", KBS_CONFIG.LINE_CHANNEL_SECRET);

    const tokenRes = await fetch("https://api.line.me/oauth2/v2.1/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenParams
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || "ไม่สามารถแลก Token กับ LINE ได้");
    }

    // 2. ดึงโปรไฟล์ผู้ใช้จาก LINE
    const profileRes = await fetch("https://api.line.me/v2/profile", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    const lineProfile = await profileRes.json();

    // 3. ค้นหาใน Firestore (ต้องมี line_user_id ตรงกัน และ status == "done")
    const committeeData = await getCommitteeByLineId(lineProfile.userId);

    if (committeeData) {
      // บันทึก Audit Log การเข้าสู่ระบบ
      await insertAuditLog("LOGIN", "เข้าสู่ระบบผ่าน KBS Portal", {
        id: lineProfile.userId,
        name: committeeData.name,
        picture: lineProfile.pictureUrl || ""
      });
      createSessionAndProceed(committeeData, lineProfile.pictureUrl || "");
    } else {
      // ยังไม่เคยลงทะเบียน -> เปิดหน้า Dropdown เลือกรายชื่อ
      pendingLineProfile = lineProfile;
      await openRegistrationView(lineProfile);
    }
  } catch (err) {
    alert("เข้าสู่ระบบไม่สำเร็จ: " + err.message);
    showView("login-view");
  }
}

async function openRegistrationView(lineProfile) {
  document.getElementById("reg-avatar").src = lineProfile.pictureUrl || "https://via.placeholder.com/72";
  document.getElementById("reg-line-name").textContent = lineProfile.displayName;

  const searchInput = document.getElementById("committee-search");
  searchInput.value = "";

  cachedUnregisteredList = await getUnregisteredCommittees();
  renderCommitteeOptions("");

  // กรองรายชื่อทันทีที่พิมพ์ (รองรับการพิมพ์เว้นวรรค เช่น "วิชชา ไชย")
  searchInput.oninput = (e) => {
    renderCommitteeOptions(e.target.value);
  };

  document.getElementById("btn-confirm-register").onclick = confirmRegistration;
  showView("register-view");
  searchInput.focus();
}

async function confirmRegistration() {
  const docId = document.getElementById("committee-select").value;
  if (!docId) {
    alert("กรุณาเลือกรายชื่อของท่านก่อนกดยืนยัน");
    return;
  }

  const btn = document.getElementById("btn-confirm-register");
  btn.disabled = true;
  btn.textContent = "กำลังบันทึกข้อมูล...";

  try {
    // เรียกใช้ registerCommitteeLineId จาก firestore.js (อัปเดต line_user_id + status: "done")
    const updatedCommittee = await registerCommitteeLineId(docId, pendingLineProfile.userId);

    // บันทึก Audit Log การลงทะเบียนครั้งแรก
    await insertAuditLog("REGISTER", `ลงทะเบียนผูกบัญชี LINE ครั้งแรก (${updatedCommittee.name})`, {
      id: pendingLineProfile.userId,
      name: updatedCommittee.name,
      picture: pendingLineProfile.pictureUrl || ""
    });

    createSessionAndProceed(updatedCommittee, pendingLineProfile.pictureUrl || "");
  } catch (err) {
    alert("บันทึกข้อมูลไม่สำเร็จ: " + err.message);
    btn.disabled = false;
    btn.textContent = "ยืนยันการลงทะเบียน";
  }
}

function createSessionAndProceed(committeeData, pictureUrl) {
  const session = {
    user: {
      docId: committeeData.docId,
      line_user_id: committeeData.line_user_id,
      name: committeeData.name,
      pos: committeeData.pos || "",
      role: committeeData.role || "staff",
      picture: pictureUrl,
      allowedSystems: committeeData.allowedSystems || ["general", "leave", "pay", "system4"]
    },
    expiresAt: Date.now() + 8 * 60 * 60 * 1000 // อายุ Session 8 ชั่วโมง
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  handleRedirectOrRender(session);
}

function handleRedirectOrRender(session) {
  const returnUrl = sessionStorage.getItem("kbs_return_url");
  if (returnUrl) {
    sessionStorage.removeItem("kbs_return_url");
    const token = btoa(unescape(encodeURIComponent(JSON.stringify(session))));
    const separator = returnUrl.includes("?") ? "&" : "?";
    window.location.href = `${returnUrl}${separator}token=${token}`;
    return;
  }
  renderPortal(session);
}

function renderPortal(session) {
  const user = session.user;
  document.getElementById("user-name").textContent = user.name;
  document.getElementById("user-pos").textContent = user.pos ? `${user.pos} (${user.role})` : user.role.toUpperCase();
  document.getElementById("user-avatar").src = user.picture || "https://via.placeholder.com/48";

  // 1. แสดงปุ่มจัดการสิทธิ์สำหรับ Admin และผูก Event กดไปหน้า role.html
  if (user.role === "admin") {
    const btnAdmin = document.getElementById("btn-admin");
    if (btnAdmin) {
      btnAdmin.classList.remove("hidden");
      btnAdmin.onclick = () => {
        window.location.href = "role.html";
      };
    }
  }

  const grid = document.getElementById("systems-grid");
  grid.innerHTML = "";

  const allowedList = Array.isArray(user.allowedSystems) ? user.allowedSystems : [];

  KBS_CONFIG.SYSTEMS.forEach((sys) => {
    const hasAccess = allowedList.includes(sys.id) || user.role === "admin";
    const card = document.createElement("div");
    card.className = `system-card ${hasAccess ? "" : "disabled"}`;
    card.innerHTML = `
      <h3>${sys.name}</h3>
      <p>${sys.desc}</p>
      <span class="status">${hasAccess ? "เข้าใช้งาน →" : "ไม่มีสิทธิ์เข้าถึง"}</span>
    `;
    if (hasAccess) {
      card.addEventListener("click", () => {
        if (sys.isExternalUrl) {
          const token = btoa(unescape(encodeURIComponent(JSON.stringify(session))));
          const separator = sys.url.includes("?") ? "&" : "?";
          window.location.href = `${sys.url}${separator}token=${token}`;
        } else {
          window.location.href = sys.url;
        }
      });
    }
    grid.appendChild(card);
  });

  // 2. ใช้ onclick แทน addEventListener เพื่อป้องกันการผูก Event ซ้ำ
  document.getElementById("btn-logout").onclick = () => {
    localStorage.removeItem(STORAGE_KEY);
    location.reload();
  };

  showView("portal-view");
}

function showView(viewId) {
  ["loading-view", "login-view", "register-view", "portal-view"].forEach((id) => {
    document.getElementById(id).classList.toggle("hidden", id !== viewId);
  });
}

function renderCommitteeOptions(keyword) {
  const selectEl = document.getElementById("committee-select");
  const countEl = document.getElementById("committee-match-count");

  // แยกคำค้นหาด้วยช่องว่าง เพื่อให้พิมพ์ "ชื่อ นามสกุล" แบบไม่ต้องพิมพ์คำนำหน้าได้
  const terms = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const filtered = cachedUnregisteredList.filter((item) => {
    if (terms.length === 0) return true;
    const fullText = `${item.name || ""} ${item.pos || ""}`.toLowerCase();
    return terms.every((term) => fullText.includes(term));
  });

  selectEl.innerHTML = "";

  if (filtered.length === 0) {
    selectEl.innerHTML = '<option value="">-- ไม่พบรายชื่อที่ตรงกับคำค้นหา --</option>';
    if (countEl) countEl.textContent = "พบ 0 รายการ";
    return;
  }

  // ถ้ากรองแล้วเหลือ 1 คนพอดี ให้เลือกชื่อนั้นให้อัตโนมัติทันที
  if (filtered.length === 1 && terms.length > 0) {
    const item = filtered[0];
    const option = document.createElement("option");
    option.value = item.docId;
    option.textContent = item.pos ? `${item.name} (${item.pos})` : item.name;
    option.selected = true;
    selectEl.appendChild(option);
    if (countEl) countEl.textContent = "พบ 1 รายการ (เลือกอัตโนมัติ)";
    return;
  }

  const defaultOpt = document.createElement("option");
  defaultOpt.value = "";
  defaultOpt.textContent = `-- กรุณาเลือกชื่อของท่าน (${filtered.length} รายชื่อ) --`;
  selectEl.appendChild(defaultOpt);

  filtered.forEach((item) => {
    const option = document.createElement("option");
    option.value = item.docId;
    option.textContent = item.pos ? `${item.name} (${item.pos})` : item.name;
    selectEl.appendChild(option);
  });

  if (countEl) {
    countEl.textContent = terms.length > 0 ? `พบ ${filtered.length} รายการ` : `ทั้งหมด ${filtered.length} รายการ`;
  }
}