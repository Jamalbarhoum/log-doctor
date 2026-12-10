import type { Category, Severity, TaskStatus } from "./types";

export const CATEGORY_META: Record<Category, { label: string; hint: string }> = {
  database: {
    label: "قاعدة البيانات",
    hint: "راجع الاستعلام المذكور في الخطأ، تأكد من الفهارس والقيود (unique / foreign key)، وتحقق من حجم الـ connection pool وأن الـ migrations مطبّقة على prod.",
  },
  external_api: {
    label: "خدمة خارجية",
    hint: "تحقق من توفر الخدمة الخارجية وصحة الـ base URL والمفاتيح، وأضف retry مع backoff و circuit breaker بدل ما يفشل الطلب كامل.",
  },
  timeout: {
    label: "مهلة / بطء",
    hint: "حدد العملية البطيئة (استعلام أو طلب خارجي)، أضف فهرس أو cache، وارفع الـ timeout فقط بعد ما تعالج سبب البطء.",
  },
  auth: {
    label: "صلاحيات ودخول",
    hint: "تأكد هل المستخدم فعلاً بدون صلاحية (سلوك صحيح) أو التوكن ينتهي/يُرفض بالخطأ. راجع إعدادات JWT والـ guards للمسار.",
  },
  validation: {
    label: "تحقق من البيانات",
    hint: "الطلب يوصل ببيانات غير صالحة. حدّد أي عميل (تطبيق/داشبورد) يرسلها، وصحّح الـ payload أو الـ DTO، ولا تسجّلها كـ error إذا كانت متوقعة.",
  },
  not_found: {
    label: "غير موجود",
    hint: "مسار أو سجل غير موجود. تحقق من الروابط في الواجهات، ومن السجلات المحذوفة، وارجع 404 واضحة بدل exception.",
  },
  resource: {
    label: "موارد السيرفر",
    hint: "ضغط على الذاكرة أو الملفات أو القرص. راقب استهلاك الحاوية، ابحث عن تسريب ذاكرة أو حلقة تحمّل بيانات كبيرة، وارفع الحدود مؤقتاً.",
  },
  payment: {
    label: "الدفع",
    hint: "أولوية عالية: تحقق من ردود بوابة الدفع والـ webhooks، وتأكد ما في عمليات معلّقة أو مكررة للعملاء.",
  },
  integration: {
    label: "تكامل (Zoho / رسائل)",
    hint: "تكامل مع نظام خارجي فشل. راجع متغيرات البيئة والمفاتيح الخاصة بالشركة/الحساب، وصلاحية التوكن، وأعد تشغيل المزامنة بعد الإصلاح.",
  },
  scheduler: {
    label: "مهام مجدولة",
    hint: "مهمة مجدولة أو job تفشل. افحص المدخلات التي تعتمد عليها، وأضف حماية لكل عنصر بدل ما يوقف الـ job كامل.",
  },
  application: {
    label: "خطأ في التطبيق",
    hint: "استثناء داخل الكود. افتح الـ stack trace، حدّد الملف والسطر، وأضف معالجة للحالة الناقصة (null / بيانات غير متوقعة).",
  },
};

export const SEVERITY_META: Record<Severity, { label: string; rank: number }> = {
  critical: { label: "حرج", rank: 4 },
  high: { label: "عالي", rank: 3 },
  medium: { label: "متوسط", rank: 2 },
  low: { label: "منخفض", rank: 1 },
};

export const STATUS_META: Record<TaskStatus, { label: string }> = {
  open: { label: "جديد" },
  in_progress: { label: "قيد الحل" },
  resolved: { label: "محلول" },
  ignored: { label: "متجاهل" },
};
