#!/bin/sh
# Builds the Android APK from apps/www (run apps/stage.js first). Needs JDK 21 and the Android SDK (GitHub ubuntu runners have both).
# Output: apps/android/mostabeen.apk — a release build signed with a throwaway key generated here (see README in the release notes).
set -e
cd "$(dirname "$0")"
npm ci --no-audit --no-fund
rm -rf www android && cp -r ../www www
npx cap add android
node ../icons.js android/app/src/main/res
M=android/app/src/main/AndroidManifest.xml
# Android 9 and older need this to write into the shared Documents folder (newer versions do not use it).
grep -q WRITE_EXTERNAL_STORAGE $M || sed -i 's#</manifest>#    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />\n</manifest>#' $M
grep -q 'android:supportsRtl="true"' $M
# Arabic as the app's declared language for the launcher label
mkdir -p android/app/src/main/res/values-ar && cp android/app/src/main/res/values/strings.xml android/app/src/main/res/values-ar/strings.xml
npx cap sync android
(cd android && ./gradlew --no-daemon assembleRelease)
BT="$ANDROID_HOME/build-tools/$(ls "$ANDROID_HOME/build-tools" | sort -V | tail -1)"
U=android/app/build/outputs/apk/release/app-release-unsigned.apk
KS="${RUNNER_TEMP:-/tmp}/throwaway.jks"
rm -f "$KS"; keytool -genkeypair -keystore "$KS" -storepass throwaway -keypass throwaway -alias mostabeen -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Mostabeen CI throwaway" >/dev/null 2>&1
"$BT/zipalign" -f -p 4 "$U" aligned.apk
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:throwaway --ks-key-alias mostabeen --out mostabeen.apk aligned.apk
"$BT/apksigner" verify --print-certs mostabeen.apk | head -3
rm -f aligned.apk "$KS"
ls -la mostabeen.apk
