Pod::Spec.new do |s|
  s.name           = 'TangowSmartReply'
  s.version        = '0.1.0'
  s.summary        = 'Gives the iOS keyboard the conversation behind the message field.'
  s.license        = 'Apache-2.0'
  s.author         = 'Tangow'
  s.homepage       = 'https://github.com/tangow-ai/tangow-bot'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
