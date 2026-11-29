#!/usr/bin/env bash
# Build the phone app.  Usage:
#   android/build.sh            bundle the levels and build the APK
#   android/build.sh --install  ...then install it on the attached phone/emulator
set -euo pipefail
cd "$(dirname "$0")"

export JAVA_HOME="${JAVA_HOME_17:-$HOME/Android/jdk-17}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
[ -f local.properties ] || echo "sdk.dir=$ANDROID_HOME" > local.properties

python3 -I tools/bundle_levels.py
./gradlew --no-daemon -q assembleRelease
APK=app/build/outputs/apk/release/app-release.apk
echo "built $(pwd)/$APK"

if [ "${1:-}" = "--install" ]; then
  # -r keeps the app's data, so saved progress survives the update
  "$ANDROID_HOME/platform-tools/adb" install -r "$APK"
fi
