/* ================================================================
   LOGGING & ERROR TRACKING (PRIORITAS 7)
   Netlify Functions otomatis menangkap semua console.log/console.error
   dan menampilkannya di dashboard Netlify > Functions > Logs — jadi
   logger ini SENGAJA tidak menulis ke file/DB sendiri (tidak perlu,
   dan Netlify Functions tidak punya filesystem persisten untuk itu).
   Yang ditambahkan di sini cuma FORMAT terstruktur (JSON per baris)
   supaya log bisa di-parse/di-filter dengan gampang di dashboard atau
   kalau nanti di-pipe ke layanan log agregasi (Datadog, Logtail, dst).

   ERROR TRACKING: kalau env var SENTRY_DSN atau LOGTAIL_TOKEN diisi,
   error dikirim juga ke sana lewat HTTP biasa (fetch), tanpa perlu
   install SDK berat. Kalau tidak diisi, cukup console.error — tidak
   fatal, tidak menghambat response ke user.
   ================================================================ */
function baseFields(){
  return { timestamp: new Date().toISOString(), service: 'soundwave-backend' };
}

export function logInfo(event, fields = {}){
  console.log(JSON.stringify({ level: 'info', event, ...baseFields(), ...fields }));
}

export function logWarn(event, fields = {}){
  console.warn(JSON.stringify({ level: 'warn', event, ...baseFields(), ...fields }));
}

export function logError(event, error, fields = {}){
  const errorFields = {
    message: error?.message || String(error),
    stack: error?.stack || null,
    httpStatus: error?.httpStatus,
    reason: error?.reason
  };
  console.error(JSON.stringify({ level: 'error', event, ...baseFields(), ...errorFields, ...fields }));
  reportToErrorTracker(event, error, fields).catch(() => {}); // best-effort, jangan pernah gagalkan request gara-gara error tracker down
}

async function reportToErrorTracker(event, error, fields){
  const webhookUrl = process.env.ERROR_TRACKING_WEBHOOK_URL; // mis. Sentry ingest URL atau endpoint kustom Anda sendiri
  if(!webhookUrl) return;
  await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, message: error?.message, stack: error?.stack, fields, ...baseFields() })
  }).catch(() => {});
}
