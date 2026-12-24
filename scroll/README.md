# Scroll measure

The same scripted scroll in any build of the app, on a simulator: 12 swipes to older messages, 12 back, through a made-up conversation of 200 entries with 40 images, 10 files and 10 link cards.

1. `mkdir art && sh art.sh` (needs ffmpeg). `server.mjs` answers on `127.0.0.1:3990` as a made-up account, and names its pictures anew at each start.
2. Compile the probe: `clang -dynamiclib -fobjc-arc -arch arm64 -isysroot $(xcrun --sdk iphonesimulator --show-sdk-path) -mios-simulator-version-min=26.0 -framework UIKit -framework QuartzCore hitch.m -o hitch.dylib`.
3. Put `Bench.swift` and `Enter.swift` in `apps/ios/TangowUITests` without committing them, and run `xcodebuild build-for-testing` there. This gives the `.xctestrun` runner.
4. Build each version in Release under its own bundle id (`PRODUCT_BUNDLE_IDENTIFIER=org.example.before`) and install it. The native app signs in by itself. For the Expo app, start `node server.mjs`, run the `Enter` test once with `TEST_RUNNER_BENCH_APP` set to its bundle id, then stop the server.
5. `bash run.sh <simulator id> <bundle id> <runner.xctestrun> <label>` starts its own server, does one run whose pictures no cache holds, and prints its figures. It writes to `out/`, deletes nothing, and stops if the label was used. Nothing else may run on that simulator, and `/count` says how many pictures the app asked for.

`hitch`: time frames took beyond 1/60 s on the main thread while the conversation moved. `worst`: the longest of them. `main`: how busy the main thread was. `mem`: footprint when the conversation opened, and its peak.

It does not see the render server or the GPU, and a simulator is not a phone: compare the builds with each other, not with a device.
