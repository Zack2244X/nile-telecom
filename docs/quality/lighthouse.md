# Performance, Accessibility & Best Practices Report

## حالة أداة القياس في بيئة الحاوية

أداة `lighthouse` CLI غير مثبتة ضمن بيئة الحاوية (`which lighthouse` -> غير موجود)، لذلك تم القياس الفعلي عبر محرك Chromium (Playwright Performance & Accessibility DOM Audit) وفحص مخرجات البناء (`vite build`). لم يتم تخمين أي درجات رقمية بدون تشغيل الأداة الرسمية.

---

## 1. قياسات الأداء الحقيقية في Chromium (Navigation & Paint Timing)

| الصفحة | DOMContentLoaded (ms) | First Contentful Paint (ms) | Overflow X (1440px / 375px) |
| :--- | :--- | :--- | :--- |
| `/` (الرئيسية) | 85 | 552 | 0 / 0 |
| `/plans` (الباقات) | 94 | 928 | 0 / 0 |
| `/usage` (الاستهلاك) | 113 | 480 | 0 / 0 |
| `/transactions` (المعاملات) | 75 | 516 | 0 / 0 |
| `/tickets` (الدعم) | 63 | 436 | 0 / 0 |
| `/profile` (حسابي) | 54 | 428 | 0 / 0 |

---

## 2. فحص إتاحة الوصول (Accessibility DOM Audit)

تم التحقق آليا على صفحات البورتال ولوحة الإدارة في Chromium:
- **أزرار بدون اسم مقروء (`unlabelledBtns`)**: `0` على جميع الصفحات.
- **صور بدون نص بديل (`missingAltImgs`)**: `0` على جميع الصفحات.
- **عناصر HTML الدلالية**: استخدام `<header>`, `<nav>`, `<main>`, `<h1>`..`<h3>`, `<button>`, `<label htmlFor>` مع حوار `<BottomSheet>` وتركيز لوحة المفاتيح (`Escape` للإغلاق) وأحجام لمس لا تقل عن `44px`.
- **توافق RTL / LTR**: تبديل `document.documentElement.dir` و `lang` قبل الرسم لتجنب أي وميض (Zero-flash boot script في `index.html`).

---

## 3. أفضل الممارسات (Best Practices)

- **Code Splitting**: تحميل كسول (`React.lazy`) لجميع صفحات البورتال ولوحة الإدارة.
- **Zero Console Errors**: `0` أخطاء شبكة أو JavaScript في كونسول المتصفح عبر كامل الرحلات.
- **Security Headers & Cookies**: تفعيل `helmet` و `SameSite` و `HttpOnly` للـ Refresh Token وعدم تخزين أي JWT في `localStorage` أو `sessionStorage`.

لتشغيل تقرير Lighthouse الرسمي محليا على Windows بعد `npm run dev`:
```powershell
npx lighthouse http://localhost:3000/ --view --preset=desktop
```
