set -eu
: "${SIMULATOR:?Set SIMULATOR to a simulator name or ID}"
case "$SIMULATOR" in
  ????????-????-????-????-????????????) target="id=$SIMULATOR" ;;
  *) target="name=$SIMULATOR" ;;
esac
# The system's Save Password prompt would cover the app during the journey.
xcrun simctl bootstatus "$SIMULATOR" -b >/dev/null
xcrun simctl spawn "$SIMULATOR" defaults write com.apple.WebUI AutoFillPasswords -bool NO
xcodebuild test -scheme Tangow -destination "platform=iOS Simulator,$target" -parallel-testing-enabled NO -derivedDataPath build "$@"
