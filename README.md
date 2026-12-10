# Adnan Video — الموقع الرسمي ولوحة التحكم (`adnan-video-site`)

هذا المستودع العام (`Adnan20262027/adnan-video-site`) هو **مصدر الحقيقة الوحيد (Single Source of Truth)** لملف التحكم عن بُعد، والموقع الرسمي لتحميل التطبيق، ولوحة الإدارة الشخصية لتطبيق **Adnan Video**.

> **تنبيه معماري:** المستودع الخاص للتطبيق (`Adnan20262027/adnan-video`) منفصل تماماً عن هذا المستودع العام. لا تربط `admin.html` أو `index.html` بالمستودع الخاص.

---

## هيكل الملفات في هذا المستودع (`main`)

| المسار داخل المستودع | الوظيفة |
| --- | --- |
| `index.html` | الموقع الرسمي العام لتحميل تطبيق الأندرويد وعرض حالة الإصدار والإعلانات |
| `admin.html` | لوحة الإدارة الشخصية العربية (RTL) لقراءة وتعديل `public/control.json` عبر GitHub API |
| `public/control.json` | ملف التحكم الموحد الذي يقرأه التطبيق والموقع وتديره لوحة الإدارة |
| `README.md` | دليل النشر وإعداد GitHub Pages وتوكن الإدارة |
| `CHANGELOG.md` | سجل الإصلاحات والتغييرات لملفات الموقع ولوحة الإدارة |

---

## تفعيل GitHub Pages

1. افتح إعدادات المستودع `Adnan20262027/adnan-video-site` ← **Settings** ← **Pages**.
2. تحت **Build and deployment** ← **Source**: اختر **Deploy from a branch**.
3. اختر الفرع **`main`** والمجلد **`/ (root)`** ثم اضغط **Save**.
4. بعد النشر يصبح الرابط المباشر:
   - الموقع الرسمي: `https://adnan20262027.github.io/adnan-video-site/`
   - لوحة الإدارة: `https://adnan20262027.github.io/adnan-video-site/admin.html`
   - رابط `control.json` الخام: `https://raw.githubusercontent.com/Adnan20262027/adnan-video-site/main/public/control.json`

---

## إعداد GitHub Fine-Grained Personal Access Token (للإدارة)

للتعديل والنشر من `admin.html`:

1. افتح **GitHub Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
2. اضغط **Generate new token**.
3. تحت **Repository access** اختر **Only select repositories** وحدد **`Adnan20262027/adnan-video-site`** فقط.
4. تحت **Repository permissions** امنح الحد الأدنى المطلوب فقط:
   - **Contents:** `Read and write`
   - اترك باقي الصلاحيات `No access`.
5. انسخ التوكن وأدخله يدوياً في حقل `GitHub Fine-Grained PAT` داخل شاشة الدخول في `admin.html` (أو من تبويب **الإعدادات ← توكن GitHub للجلسة**).

> **الأمان:** لا تقم أبداً بكتابة التوكن داخل أي ملف HTML/JS/JSON. التوكن يُحفظ داخل `sessionStorage` للجلسة الحالية فقط ويمكن مسحه فوراً عبر زر **«مسح التوكن»** أو **«تسجيل الخروج»**.
> قفل `PIN` في `admin.html` هو قفل راحة محلي في متصفحك فقط، وليس مصادقة خادم قوية.

---

## ملاحظة حول تطبيق الأندرويد (`VITE_CONTROL_URL`)

- يقرأ تطبيق الأندرويد ملف التحكم من `GITHUB_RAW_CONTROL_URL` في `src/services/remoteControl.ts` مع دعم تجاوز اختياري وقت البناء عبر `VITE_CONTROL_URL`.
- تأكد قبل إصدار أي ملف APK جديد من أن `src/services/remoteControl.ts` في المستودع الخاص `adnan-video` يشير إلى:
  `https://raw.githubusercontent.com/Adnan20262027/adnan-video-site/main/public/control.json`
  (أو مرّر الرابط عبر `VITE_CONTROL_URL` أثناء البناء).

---

## القنوات الرسمية

- **القناة الرسمية:** [@adnan_downloader](https://t.me/adnan_downloader)
- **الدعم الفني:** [@L55056](https://t.me/L55056)
