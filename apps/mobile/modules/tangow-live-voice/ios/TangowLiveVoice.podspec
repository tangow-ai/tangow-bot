Pod::Spec.new do |s|
  s.name           = 'TangowLiveVoice'
  s.version        = '0.1.0'
  s.summary        = 'Controls the audio session for live voice.'
  s.license        = 'Apache-2.0'
  s.author         = 'Tangow'
  s.homepage       = 'https://github.com/tangow-ai/tangow-bot'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'JitsiWebRTC'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
