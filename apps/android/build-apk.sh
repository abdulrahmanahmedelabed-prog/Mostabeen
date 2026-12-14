#!/bin/sh
# Builds the Android APK from apps/www (run apps/stage.js first). Needs JDK 21 and the Android SDK (GitHub ubuntu runners have both).
# Output: apps/android/mostabeen.apk — a release build signed with a throwaway key generated here (see README in the release notes).
set -e
cd "$(dirname "$0")"
npm ci --no-audit --no-fund
rm -rf www android && cp -r ../www www
# MB_SMOKE=1 builds a separate test APK with WebView debugging on (for the emulator smoke test in CI); never released.
if [ -n "$MB_SMOKE" ]; then node -e "const f='capacitor.config.json',c=JSON.parse(require('fs').readFileSync(f));c.android.webContentsDebuggingEnabled=true;require('fs').writeFileSync(f,JSON.stringify(c,null,2))"; fi
npx cap add android
node ../icons.js android/app/src/main/res
# Version: versionCode grows with every CI run (GitHub run number) so a new APK installs over the old one when signed with
# the same (fixed) key; versionName 1.0.<run>. Local builds without GITHUB_RUN_NUMBER get 1 / 1.0.0.
VC="${GITHUB_RUN_NUMBER:-1}"; VN="1.0.${GITHUB_RUN_NUMBER:-0}"
G=android/app/build.gradle
sed -i -E "s/versionCode [0-9]+/versionCode $VC/; s/versionName \"[^\"]*\"/versionName \"$VN\"/" $G
grep -q "versionCode $VC" $G && grep -q "versionName \"$VN\"" $G && echo "version $VN ($VC)"
M=android/app/src/main/AndroidManifest.xml
# Android 9 and older need this to write into the shared Documents folder (newer versions do not use it).
grep -q WRITE_EXTERNAL_STORAGE $M || sed -i 's#</manifest>#    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />\n</manifest>#' $M
grep -q 'android:supportsRtl="true"' $M
# Arabic as the app's declared language for the launcher label
mkdir -p android/app/src/main/res/values-ar && cp android/app/src/main/res/values/strings.xml android/app/src/main/res/values-ar/strings.xml
npx cap sync android
# Maven Central sometimes answers 429 (rate limit) to CI runners: retry twice with a pause before giving up.
for i in 1 2 3; do (cd android && ./gradlew --no-daemon assembleRelease) && break; [ $i = 3 ] && exit 1; echo "gradle failed, retry $i in 60 s"; sleep 60; done
BT="$ANDROID_HOME/build-tools/$(ls "$ANDROID_HOME/build-tools" | sort -V | tail -1)"
U=android/app/build/outputs/apk/release/app-release-unsigned.apk
# A fixed key (repository secrets ANDROID_KEYSTORE_B64 / ANDROID_KEYSTORE_PASS) lets a new APK install over the old one and keep its data.
# Without the secrets a throwaway key is generated, and users must uninstall before updating.
KS="${RUNNER_TEMP:-/tmp}/release.jks"; rm -f "$KS"
if [ -n "$ANDROID_KEYSTORE_B64" ] && [ -n "$ANDROID_KEYSTORE_PASS" ]; then
  printf '%s' "$ANDROID_KEYSTORE_B64" | base64 -d > "$KS"; KP="$ANDROID_KEYSTORE_PASS"
else
  KP=throwaway; keytool -genkeypair -keystore "$KS" -storepass "$KP" -keypass "$KP" -alias mostabeen -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Mostabeen CI throwaway" >/dev/null 2>&1
fi
"$BT/zipalign" -f -p 4 "$U" aligned.apk
"$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$KP" --ks-key-alias mostabeen --out mostabeen.apk aligned.apk
"$BT/apksigner" verify --print-certs mostabeen.apk | head -3
rm -f aligned.apk "$KS"
ls -la mostabeen.apk
