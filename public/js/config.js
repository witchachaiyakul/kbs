// 1. บังคับเปลี่ยนจาก http:// เป็น https:// ทันทีเมื่อเปิดบนเว็บจริง
if (window.location.protocol === "http:" && !["localhost", "127.0.0.1"].includes(window.location.hostname)) {
  window.location.replace(window.location.href.replace("http:", "https:"));
}

const isLocalhost = ["localhost", "127.0.0.1"].includes(window.location.hostname);

export const KBS_CONFIG = {
  // ตั้งค่า LINE Login
  LINE_CHANNEL_ID: "2012615849",
  LINE_CHANNEL_SECRET: "468de18a5c93b9838c3a1b88c327d59a",
  MAIN_PORTAL_URL: "https://kbs-gm.web.app/",
  
  // ล็อกค่า REDIRECT_URI ให้เป็น https:// เสมอเมื่ออยู่บนเว็บจริง
  REDIRECT_URI: isLocalhost 
    ? window.location.origin + window.location.pathname 
    : "https://kbs-gm.web.app/",

  // รายชื่อระบบย่อย
  SYSTEMS: [
    {
      id: "general",
      name: "งานบริหารทั่วไป",
      desc: "แจ้งซ่อม จองห้อง ขอรถ หรือกลุ่มบริหารทั่วไป",
      url: new URL("./general/", window.location.href).href,
      isExternalUrl: false
    },
    {
      id: "pay",
      name: "งานงบประมาณ",
      desc: "พิมพ์เบิกจ่าย พัสดุ หรือกลุ่มบริหารงบประมาณ",
      url: new URL("./pay/", window.location.href).href,
      isExternalUrl: false
    }
    /* ปิดแสดงผลชั่วคราว
    {
      id: "academic",
      name: "งานวิชาการ",
      desc: "ส่งแผน หรือกลุ่มวิชาการ",
      url: "https://kbs-gm.web.app/academic/",
      isExternalUrl: false
    },
    {
      id: "hr",
      name: "งานบุคคล",
      desc: "ยื่นใบลา ตรวจสอบวันลาหรือกลุ่มบริหารบุคคล",
      url: "https://kbs-gm.web.app/hr/",
      isExternalUrl: false
    }
    */
  ]
};