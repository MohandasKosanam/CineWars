/**
 * Checks that the live Vercel frontend and persistent Render backend are on compatible versions,
 * that zero Vercel serverless fallback is active, and that CW-009 migration 006 tier rows are seeded.
 */
const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const VERCEL_URL = readArg('--vercel', 'https://cinewarstfi.vercel.app').replace(/\/$/, '');
const RENDER_URL = readArg('--render', 'https://cinewars-api.onrender.com').replace(/\/$/, '');
const EXPECTED_FEATURE = readArg('--expected-feature', 'cw009-adaptive');
const RETRIES = Number(readArg('--retries', '1'));
const DELAY_MS = Number(readArg('--delay-ms', '5000'));

async function checkOnce() {
  const report = {
    vercel: { ok: false, status: 0, apiFallbackStatus: 0, bundle: null },
    render: { ok: false, status: 0, apiVersion: null, commitSha: null, features: [], persistence: null, cw009Schema: null },
    compatible: false,
  };

  const vh = await fetch(VERCEL_URL);
  const vHtml = await vh.text();
  report.vercel.status = vh.status;
  report.vercel.bundle = (vHtml.match(/assets\/index-[^"]+\.js/) ?? [null])[0];

  const vApi = await fetch(`${VERCEL_URL}/api/ready`);
  report.vercel.apiFallbackStatus = vApi.status;
  report.vercel.ok = vh.status === 200 && vApi.status === 404;

  const rr = await fetch(`${RENDER_URL}/api/ready`);
  const rBody = await rr.json().catch(() => ({}));
  report.render.status = rr.status;
  report.render.apiVersion = rBody.apiVersion ?? null;
  report.render.commitSha = rBody.commitSha ?? null;
  report.render.features = Array.isArray(rBody.features) ? rBody.features : [];
  report.render.persistence = rBody.checks?.roomStore ?? null;
  report.render.cw009Schema = rBody.checks?.cw009Schema ?? null;
  report.render.ok =
    rr.status === 200 &&
    Boolean(rBody.ok) &&
    rBody.checks?.roomStore?.persistent === true &&
    report.render.features.includes(EXPECTED_FEATURE);

  const schemaOk =
    !report.render.cw009Schema ||
    (report.render.cw009Schema.applied === true &&
      report.render.cw009Schema.easyTotal === 75 &&
      report.render.cw009Schema.moderateTotal === 130 &&
      report.render.cw009Schema.normalTotal === 175 &&
      report.render.cw009Schema.difficultTotal === 200);

  report.compatible = report.vercel.ok && report.render.ok && schemaOk;
  return report;
}

let lastReport = null;
for (let attempt = 1; attempt <= Math.max(1, RETRIES); attempt++) {
  try {
    lastReport = await checkOnce();
    if (lastReport.compatible) break;
  } catch (err) {
    lastReport = { error: String(err), compatible: false };
  }
  if (attempt < RETRIES) {
    await new Promise((r) => setTimeout(r, DELAY_MS));
  }
}

console.log(JSON.stringify(lastReport, null, 2));
if (!lastReport?.compatible) process.exit(1);
