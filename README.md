# Nile Telecom — Prepaid Telecom Management App

واجهة (React + Vite) + باك اند (Express) تعمل فوق قاعدة بيانات **SQLite** مبنية حرفياً من
سكريبت MySQL المعتمد `prepaid_telecom` (النموذج ERD T1–T18) عبر **طبقة تحويل MySQL → SQLite**.

---

## الفكرة المعمارية

```
┌─────────────────────────────  متصفح  ─────────────────────────────┐
│  React SPA (src/)  —  نفس الواجهة بدون تعديل يُذكر               │
└──────────────────────────────┬────────────────────────────────────┘
                               │  /api/v1/*  (نفس عقود REST السابقة)
┌──────────────────────────────▼────────────────────────────────────┐
│  Express (server/)                                                │
│  services/*  ← مكتوبة بلهجة MySQL 8.0 حرفياً                      │
└──────────────────────────────┬────────────────────────────────────┘
                               │
┌──────────────────────────────▼────────────────────────────────────┐
│  طبقة التحويل  server/db/mysql2sqlite.ts                          │
│  AUTO_INCREMENT, ENGINE/CHARSET, UNIQUE KEY, GROUP_CONCAT(…       │
│  SEPARATOR …), DATE_ADD/NOW()-INTERVAL, LIMIT x,y, backticks …    │
└──────────────────────────────┬────────────────────────────────────┘
                               │  SQLite dialect
┌──────────────────────────────▼────────────────────────────────────┐
│  SQLite (server/db/nile.db)  —  18 جدول ERD + 5 جداول تطبيقية     │
└───────────────────────────────────────────────────────────────────┘
```

- **قاعدة البيانات** تُنشأ من الملف الأصلي `server/db/schema/prepaid_telecom_mysql.sql`
  (نفس سكريبتك: 18 جدول، 23 علاقة FK، قيود CHECK، البيانات التجريبية كاملة).
  أي تعديل مستقبلي على السكريبت يُطبّق بمجرد إعادة تشغيل `npm run db:init`.
- **طبقة التحويل** تستقبل أي أمر بصيغة MySQL وتترجمه تشغيلياً؛ لذلك كل كود
  الخدمات مكتوب بلهجة MySQL (نفس أسلوب استعلامات Q1–Q13 في السكريبت).
- **SQL Console** داخل لوحة الأدمن (`/admin/sql`) تنفّذ أي استعلام MySQL للقراءة
  فقط وتعرض النتيجة + SQL بعد الترجمة + التحذيرات — جاهزة لتجربة Q1–Q13.

## التشغيل في VS Code

```bash
npm install        # يثبّت الحزم (better-sqlite3 تُبنى تلقائياً)
npm run db:init    # يبني nile.db من سكريبت MySQL الأصلي (يمكن إعادة تشغيله في أي وقت)
npm run dev        # يشغّل الواجهة + الباك اند معاً على http://localhost:3000
```

- المتصفح: `http://localhost:3000`
- البناء للإنتاج: `npm run build && npm start`

## حسابات الدخول (مولّدة تلقائياً من بيانات ERD)

| الدور | البريد | كلمة المرور |
| --- | --- | --- |
| مدير فرع (ADMIN) | `hoda.abdel.rahman.fathy@niletelecom.eg` | `NileAdmin@2026!` |
| موظف خدمة (AGENT) | `mostafa.adel.kamal@niletelecom.eg` | `NileAgent@2026!` |
| عميل | `ahmed.sabry@example.com` | `NileDemo@2026!` |
| عميلة | `mona.elsayed@example.com` | `NileDemo@2026!` |

- مروحة الموظفين: كل موظف نشط له حساب بإيميل مولّد من اسمه `name@niletelecom.eg`.
- كريم حسن (Suspended) وتارك يوسف (Closed) لا يستطيعان تسجيل الدخول — سلوك مقصود.
- الحسابات مخزّنة في جدول تطبيقي `APP_ACCOUNTS` (خارج الـ ERD حفاظاً على
  نقاء النموذج المعتمد؛ كلمات المرور مت hashes بـ argon2id).

## قواعد العمل B1–B8 (نفس توثيق `docs/business-rules.md`)

| القاعدة | التنفيذ |
| --- | --- |
| B1 | كل سجل استهلاك إما مشمول باشتراك (بدون `USAGE_CHARGES`) أو مخصوم من الرصيد بصف `USAGE_CHARGES` واحدة |
| B2 | الخط في سجل الاستهلاك = خط الاشتراك = خط معاملة الخصم |
| B3 | تعيين مفتوح واحد كحد أقصى لكل رقم/شريحة/خط (`End_Date IS NULL`) + فحص خدمي 409 |
| B4 | اشتراك يشير دائماً لمعاملة `Plan_Purchase` مكتملة على نفس الخط |
| B5 | أي باقة تحتوي على allowances واحدة على الأقل |
| B6 | الباقة المبيعة مجمّدة: أي تعديل ينشئ صف `PLANS` جديد (الإصدار يُحسب من عدد الصفوف بنفس الاسم) |
| B7 | سعر التجاوز من `Extra_Unit_Price` للاشتراك النشط وإلا `Default_Unit_Price`، ويُجمّد وقت الخصم |
| B8 | الرصيد والوحدات المتبقية **محسوبة دائماً** من `TRANSACTIONS`/`USAGE_RECORDS` — لا يوجد عمود يخزّنهما |

### خرائط مهمة (ERD ↔ التطبيق)

- **الفلوس**: الـ ERD تخزّن EGP عشري (DECIMAL)، والـ API يتحدث بالـ piasters (EGP × 100) —
  نفس وحدة الواجهة الأصلية؛ التحويل يتم في `server/db/mapping.ts`.
- **أنواع المعاملات**: الـ ERD تسمح فقط بـ `Recharge / Plan_Purchase / Usage_Debit`:
  - شحن نيل باي (Top_Up) → `Recharge` برقم `Recharge_Serial = NTX-…`
  - إضافة رصيد إدارية (Adjustment) → `Recharge` برقم بادئته `ADJ-…`
  - الاسترداد (Refund) → عكس صف الأصل إلى `Transaction_Status='Reversed'` + سبب في الميتا وسجل التدقيق
  - الخصم للاستهلاك (Usage_Deduction) → `Usage_Debit` (Payment_Method وRecharge_Serial يبقيان NULL مطابقة لقيود CHECK)
- **جداول تطبيقية إضافية** (خارج ERD عمداً): `APP_ACCOUNTS`, `APP_TRANSACTION_META`
  (رموز المرجع/الوصف/انتهاء نافذة الدفع), `APP_TICKET_REPLIES` (ردود العملاء —
  لأن `TICKET_UPDATES.Employee_ID` NOT NULL في الـ ERD), `Audit_Logs`, `Idempotency_Keys`.

## بنية المشروع

```
server/
  db/
    schema/prepaid_telecom_mysql.sql   ← سكريبت MySQL الأصلي (المصدر الوحيد للحقيقة)
    mysql2sqlite.ts                    ← طبقة التحويل
    sqlite.ts                          ← غلاف better-sqlite3 + دوال MySQL المخصصة
    mapping.ts                         ← خرائط الأموال/التواريخ/الأنواع بين ERD والـ API
    nile.db                            ← قاعدة البيانات (تُنشأ بـ db:init)
  scripts/init-db.ts                   ← يبني القاعدة من السكريبت + جداول التطبيق + الحسابات
  services/                            ← منطق العمل بلهجة MySQL
  routes/                              ← REST API (auth / portal / admin / sql-console)
  middleware/                          ← JWT, CSRF, rate limit, validation
src/                                   ← واجهة React (Vite + Tailwind + React Query)
```

## ملاحظات

- `npm run db:init` يعيد بناء القاعدة من الصفر من السكريبت — استخدمه بعد أي تعديل
  على `prepaid_telecom_mysql.sql`.
- وضع `SQL Console` للقراءة فقط (SELECT/WITH/PRAGMA) ويظهر الاستعلام بعد الترجمة.
- السجل التدقيقي يسجّل الدخول والتغييرات الحساسة تلقائياً.
