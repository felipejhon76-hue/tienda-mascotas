// Capacitor regenera el código de phonegap-nfc en cada actualización.
const fs = require('node:fs');
if (process.env.CAPACITOR_PLATFORM_NAME !== 'android') process.exit(0);

const file = 'android/capacitor-cordova-android-plugins/src/main/java/com/chariotsolutions/nfc/plugin/NfcPlugin.java';
const source = fs.readFileSync(file, 'utf8');
// El sistema agrega los datos de la etiqueta al intent explícito de la actividad.
const original = 'PendingIntent.getActivity(activity, 0, intent, 0)';
const fixed = 'PendingIntent.getActivity(activity, 0, intent, android.os.Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)';
// SDK 36 ya no expone Android Beam. La app utiliza etiquetas NDEF,
// cuyo registro, lectura y escritura son independientes del envío entre móviles.
const start = source.indexOf('    private void startNdefBeam(');
const end = source.indexOf('    private void addToTechList(', start);
if (!source.includes(original) || start < 0 || end < 0) {
  if (source.includes(fixed) && !source.includes('nfcAdapter.setBeamPushUris(')) process.exit(0);
  throw new Error('Revisar la compatibilidad de la nueva versión de phonegap-nfc');
}
const beam = `    private void startNdefBeam(CallbackContext callback, Uri[] uris) {
        callback.error(STATUS_NDEF_PUSH_DISABLED);
    }

    private void startNdefPush(CallbackContext callback) {
        callback.error(STATUS_NDEF_PUSH_DISABLED);
    }

    private void stopNdefPush() {}
    private void stopNdefBeam() {}

`;
const patched = (source.slice(0, start) + beam + source.slice(end))
  .replace(original, fixed)
  .replace(/if \(p2pMessage != null\)\s*\{\s*nfcAdapter\.setNdefPushMessage\(p2pMessage, getActivity\(\)\);\s*\}/, '');
fs.writeFileSync(file, patched);
