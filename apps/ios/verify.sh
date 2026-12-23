set -eu
xcodebuild test -scheme Tangow -destination "platform=iOS Simulator,name=${SIMULATOR:?Set SIMULATOR to your simulator name}" -parallel-testing-enabled NO -derivedDataPath build
