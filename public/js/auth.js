import { KBS_CONFIG } from "./config.js?v=04122026-v4";
import { 
  getCommitteeByLineId, 
  getUnregisteredCommittees, 
  registerCommitteeLineId, 
  insertAuditLog 
} from "./firestore.js?v=09122026-v9";

// ============================================================================
// ⚙️ DEV MODE CONFIGURATION (ตั้งเป็น false เมื่อต้องการ Deploy ขึ้นเว็บจริง)
// ============================================================================
const IS_DEV_MODE = false;
const DEV_LINE_USER_ID = "Uee9e25daa4093ff804637d5c55c6be03";

const STORAGE_KEY = "kbs_user_session";
const RETURN_URL_KEY = "kbs_return_url";
let pendingLineProfile = null;
let cachedUnregisteredList = [];
let isDropdownOutsideBound = false;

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
  const incomingRedirect = urlParams.get("redirect");

  if (incomingRedirect) {
    localStorage.setItem(RETURN_URL_KEY, incomingRedirect);
  }

  // 1. กรณีเพิ่งกลับมาจาก LINE Login
  if (code) {
    window.history.replaceState({}, document.title, window.location.pathname);
    await processLineCallback(code);
    return;
  }

  // 2. ตรวจสอบ Session เดิมในเครื่อง
  const rawSession = localStorage.getItem(STORAGE_KEY);
  if (rawSession) {
    try {
      const session = JSON.parse(rawSession);
      if (session && session.user && (!session.expiresAt || Date.now() < session.expiresAt)) {
        handleRedirectOrRender(session);
        return;
      }
    } catch (e) {
      console.warn("⚠️ Session เดิมไม่สมบูรณ์ กำลังล้างค่า:", e);
    }
    localStorage.removeItem(STORAGE_KEY);
  }

  // 3. แสดงหน้า Login
  showView("login-view");
  const btnLineLogin = document.getElementById("btn-line-login");
  if (btnLineLogin) {
    btnLineLogin.addEventListener("click", startLineLogin);
  }
});

function startLineLogin() {
  const returnUrl = new URLSearchParams(window.location.search).get("redirect");
  if (returnUrl) localStorage.setItem(RETURN_URL_KEY, returnUrl);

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
      await insertAuditLog("LOGIN", "เข้าสู่ระบบผ่าน KBS Portal", {
        id: lineProfile.userId,
        name: committeeData.name,
        picture: lineProfile.pictureUrl || ""
      });
      createSessionAndProceed(committeeData, lineProfile.pictureUrl || "");
    } else {
      pendingLineProfile = lineProfile;
      await openRegistrationView(lineProfile);
    }
  } catch (err) {
    alert("เข้าสู่ระบบไม่สำเร็จ: " + err.message);
    showView("login-view");
  }
}

async function openRegistrationView(lineProfile) {
  document.getElementById("reg-avatar").src = lineProfile.pictureUrl || "https://cdn-icons-png.flaticon.com/512/149/149071.png";
  document.getElementById("reg-line-name").textContent = lineProfile.displayName;

  const searchInput = document.getElementById("committee-search");
  const hiddenSelect = document.getElementById("committee-select");
  const dropdownEl = document.getElementById("committee-dropdown");
  const clearBtn = document.getElementById("btn-clear-search");

  searchInput.value = "";
  hiddenSelect.value = "";
  clearBtn.style.display = "none";

  cachedUnregisteredList = await getUnregisteredCommittees();
  renderCommitteeDropdown("");

  searchInput.oninput = (e) => {
    hiddenSelect.value = "";
    searchInput.style.borderColor = "#cbd5e1";
    clearBtn.style.display = e.target.value ? "block" : "none";
    renderCommitteeDropdown(e.target.value);
    dropdownEl.style.display = "block";
  };

  searchInput.onfocus = () => {
    renderCommitteeDropdown(searchInput.value);
    dropdownEl.style.display = "block";
  };

  clearBtn.onclick = () => {
    searchInput.value = "";
    hiddenSelect.value = "";
    searchInput.style.borderColor = "#cbd5e1";
    clearBtn.style.display = "none";
    renderCommitteeDropdown("");
    dropdownEl.style.display = "block";
    searchInput.focus();
  };

  if (!isDropdownOutsideBound) {
    isDropdownOutsideBound = true;
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#register-view div[style*='position: relative']")) {
        dropdownEl.style.display = "none";
      }
    });
  }

  document.getElementById("btn-confirm-register").onclick = confirmRegistration;
  showView("register-view");
}

async function confirmRegistration() {
  const docId = document.getElementById("committee-select").value;
  if (!docId) {
    alert("กรุณาเลือกรายชื่อของท่านจากรายการก่อนกดยืนยัน");
    return;
  }

  const btn = document.getElementById("btn-confirm-register");
  btn.disabled = true;
  btn.textContent = "กำลังบันทึกข้อมูล...";

  try {
    const updatedCommittee = await registerCommitteeLineId(docId, pendingLineProfile.userId);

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

function isSafeRedirectUrl(urlStr) {
  try {
    const parsed = new URL(urlStr, window.location.origin);
    return (
      parsed.origin === window.location.origin ||
      parsed.hostname.endsWith(".web.app") ||
      parsed.hostname.endsWith(".firebaseapp.com") ||
      ["localhost", "127.0.0.1"].includes(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function handleRedirectOrRender(session) {
  const returnUrl = localStorage.getItem(RETURN_URL_KEY);
  if (returnUrl) {
    localStorage.removeItem(RETURN_URL_KEY);
    if (isSafeRedirectUrl(returnUrl)) {
      const token = btoa(unescape(encodeURIComponent(JSON.stringify(session))));
      const separator = returnUrl.includes("?") ? "&" : "?";
      window.location.href = `${returnUrl}${separator}token=${token}`;
      return;
    }
  }
  renderPortal(session);
}

function renderPortal(session) {
  const user = session.user;
  document.getElementById("user-name").textContent = user.name;
  document.getElementById("user-pos").textContent = user.pos ? `${user.pos} (${user.role})` : user.role.toUpperCase();
  document.getElementById("user-avatar").src = user.picture || "https://cdn-icons-png.flaticon.com/512/149/149071.png";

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

  document.getElementById("btn-logout").onclick = () => {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(RETURN_URL_KEY);
    location.reload();
  };

  showView("portal-view");
}

function showView(viewId) {
  ["loading-view", "login-view", "register-view", "portal-view"].forEach((id) => {
    document.getElementById(id).classList.toggle("hidden", id !== viewId);
  });
}

function renderCommitteeDropdown(keyword) {
  const dropdownEl = document.getElementById("committee-dropdown");
  const countEl = document.getElementById("committee-match-count");
  const searchInput = document.getElementById("committee-search");
  const hiddenSelect = document.getElementById("committee-select");
  const clearBtn = document.getElementById("btn-clear-search");

  const terms = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const filtered = cachedUnregisteredList.filter((item) => {
    if (terms.length === 0) return true;
    const fullText = `${item.name || ""} ${item.pos || ""}`.toLowerCase();
    return terms.every((term) => fullText.includes(term));
  });

  dropdownEl.innerHTML = "";

  if (countEl) {
    countEl.textContent = terms.length > 0 ? `พบ ${filtered.length} รายการ` : `ทั้งหมด ${filtered.length} รายการ`;
  }

  if (filtered.length === 0) {
    dropdownEl.innerHTML = `<li style="padding:12px; text-align:center; color:#64748b; font-size:14px;">ไม่พบรายชื่อที่ตรงกับ "${keyword}"</li>`;
    return;
  }

  filtered.forEach((item) => {
    const li = document.createElement("li");
    const labelText = item.pos ? `${item.name} (${item.pos})` : item.name;
    li.style.cssText = "padding:10px 12px; border-radius:8px; cursor:pointer; font-size:15px; color:#1e293b; transition:background 0.15s;";
    li.innerHTML = `<strong>${item.name}</strong>${item.pos ? ` <span style="color:#64748b; font-size:13px;">(${item.pos})</span>` : ""}`;

    li.onmouseenter = () => (li.style.background = "#eff6ff");
    li.onmouseleave = () => (li.style.background = "transparent");

    li.onclick = () => {
      searchInput.value = labelText;
      hiddenSelect.value = item.docId;
      searchInput.style.borderColor = "#10b981";
      clearBtn.style.display = "block";
      dropdownEl.style.display = "none";
    };

    dropdownEl.appendChild(li);
  });
}