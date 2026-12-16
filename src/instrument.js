// استبيان ميداني بسيط مبني على عنوان البحث — لا أرقام ولا نتائج مخترعة.
// مشترك بين ملف الـPDF وملف Word عشان النص يطلع واحد في الاتنين.

export function defaultInstrument(rtl, topicTitle) {
  const t = String(topicTitle || "").trim();
  if (!rtl) {
    return {
      intro: "A questionnaire of 11 statements answered with one of three choices (Yes, Sometimes, No), plus two open questions.",
      items: [
        `I can explain what "${t}" means in my own words.`,
        "I can link this topic to what we study in class.",
        "I notice this topic in my daily life at home, at school or online.",
        "I look for extra information about this topic outside the textbook.",
        "I check whether a piece of information is correct before I use it.",
        "I can tell a documented fact from an unsupported claim about this topic.",
        "I have discussed this topic with classmates or with my family.",
        "I think this topic matters for Grade 11 students.",
        "I can explain one idea from this topic with an example of my own.",
        "Our lessons helped me understand this topic more deeply.",
        "I think I will use what I learned here after school."
      ],
      open: [
        "(Open question) Describe a situation where you noticed this topic in your life, and what you did.",
        "(Open question) What would you suggest to your school to raise awareness of this topic among students?"
      ],
      note: "The results table is completed after the questionnaire is applied, from the students' actual answers."
    };
  }
  return {
    intro: "استبيان من 11 عبارة تُجاب بواحد من ثلاثة اختيارات (نعم، أحيانًا، لا)، وسؤالين مفتوحين.",
    items: [
      `أعرف معنى «${t}»، وأستطيع أن أشرحه لزميلي بكلماتي.`,
      "أستطيع أن أربط هذا الموضوع بما ندرسه في الحصة.",
      "ألاحظ هذا الموضوع في حياتي اليومية في البيت أو المدرسة أو على الإنترنت.",
      "أبحث عن معلومات إضافية عن هذا الموضوع خارج الكتاب المدرسي.",
      "أتأكد من صحة المعلومة قبل أن أستخدمها في كلامي أو كتابتي.",
      "أستطيع أن أفرّق بين المعلومة الموثقة والكلام غير الموثق في هذا الموضوع.",
      "ناقشت هذا الموضوع مع زملائي أو مع أسرتي.",
      "أعتقد أن هذا الموضوع مهم لطلاب الصف الثاني الثانوي.",
      "أستطيع أن أشرح فكرة من هذا الموضوع بمثال من عندي.",
      "ساعدتني الدروس على فهم هذا الموضوع بعمق أكبر.",
      "أعتقد أنني سأستخدم ما تعلمته فيه بعد المدرسة."
    ],
    open: [
      "(سؤال مفتوح) اذكر موقفًا لاحظت فيه موضوع البحث في حياتك، وماذا فعلت؟",
      "(سؤال مفتوح) ما المقترحات التي تقدمها لمدرستك لنشر الوعي بموضوع البحث بين الطلاب؟"
    ],
    note: "يُستكمل جدول النتائج بعد تطبيق الاستبيان من واقع الإجابات الفعلية للطلاب."
  };
}
