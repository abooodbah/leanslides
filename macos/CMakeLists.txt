# LeanSlides for macOS: AppKit and the system WKWebView, a universal
# application bundle. Added by the root CMakeLists.txt on Apple platforms,
# after the portable core, so leanslides_core already exists.

if(NOT APPLE)
  message(FATAL_ERROR "The LeanSlides macOS target requires an Apple toolchain.")
endif()

option(LEANSLIDES_BUILD_HOSTS "Build the macOS host" ON)
if(NOT LEANSLIDES_BUILD_HOSTS)
  return()
endif()
enable_language(OBJCXX)

if(NOT CMAKE_OSX_ARCHITECTURES)
  message(STATUS "CMAKE_OSX_ARCHITECTURES is not set; a release needs arm64;x86_64.")
endif()

set(LEANSLIDES_ROOT "${PROJECT_SOURCE_DIR}")
set(LEANSLIDES_GENERATED_DIR "${CMAKE_BINARY_DIR}/generated")
set(LEANSLIDES_BUNDLE_IDENTIFIER "io.github.abooodbah.LeanSlides" CACHE STRING
    "Reverse-DNS bundle identifier")
set(LEANSLIDES_BUILD_NUMBER "1" CACHE STRING "Monotonic CFBundleVersion value")

configure_file(
  "${LEANSLIDES_ROOT}/cmake/leanslides-version.h.in"
  "${LEANSLIDES_GENERATED_DIR}/leanslides-version.h"
  @ONLY)
configure_file(
  "${CMAKE_CURRENT_LIST_DIR}/Info.plist.in"
  "${CMAKE_CURRENT_BINARY_DIR}/Info.plist"
  @ONLY)

add_executable(LeanSlides MACOSX_BUNDLE
  src/main.mm
  src/LSAppDelegate.mm
  src/LSDocument.mm
  src/LSDocumentController.mm
  src/LSDocumentWindowController.mm
  src/LSEditor.mm
  src/LSSchemeHandler.mm
  src/LSTiming.mm)

target_include_directories(LeanSlides PRIVATE
  "${LEANSLIDES_ROOT}/src"
  "${LEANSLIDES_GENERATED_DIR}"
  "${CMAKE_CURRENT_LIST_DIR}/src")
target_compile_features(LeanSlides PRIVATE cxx_std_17)
target_compile_options(LeanSlides PRIVATE
  -Wall -Wextra
  $<$<COMPILE_LANGUAGE:CXX,OBJCXX>:-Wpedantic>
  $<$<COMPILE_LANGUAGE:OBJCXX>:-fobjc-arc>)
target_link_libraries(LeanSlides PRIVATE
  leanslides_core
  "-framework AppKit"
  "-framework WebKit"
  "-framework UniformTypeIdentifiers")

set_target_properties(LeanSlides PROPERTIES
  OUTPUT_NAME "LeanSlides"
  MACOSX_BUNDLE TRUE
  MACOSX_BUNDLE_GUI_IDENTIFIER "${LEANSLIDES_BUNDLE_IDENTIFIER}"
  MACOSX_BUNDLE_INFO_PLIST "${CMAKE_CURRENT_BINARY_DIR}/Info.plist"
  XCODE_ATTRIBUTE_CLANG_ENABLE_OBJC_ARC "YES"
  XCODE_ATTRIBUTE_CODE_SIGNING_ALLOWED "NO"
  XCODE_ATTRIBUTE_CODE_SIGNING_REQUIRED "NO"
  XCODE_ATTRIBUTE_ENABLE_HARDENED_RUNTIME "YES"
  XCODE_ATTRIBUTE_MACOSX_DEPLOYMENT_TARGET "${CMAKE_OSX_DEPLOYMENT_TARGET}"
  XCODE_ATTRIBUTE_ONLY_ACTIVE_ARCH "NO")
set_property(TARGET LeanSlides PROPERTY
  XCODE_ATTRIBUTE_PRODUCT_BUNDLE_IDENTIFIER "${LEANSLIDES_BUNDLE_IDENTIFIER}")

# The reader assets are the same files the Windows host ships, copied to
# Resources/assets; the licence and notices sit beside them.
add_custom_command(TARGET LeanSlides POST_BUILD
  COMMAND "${CMAKE_COMMAND}" -E remove_directory "$<TARGET_FILE_DIR:LeanSlides>/../Resources/assets"
  COMMAND "${CMAKE_COMMAND}" -E make_directory "$<TARGET_FILE_DIR:LeanSlides>/../Resources"
  COMMAND "${CMAKE_COMMAND}" -E copy_directory
          "${LEANSLIDES_ROOT}/assets" "$<TARGET_FILE_DIR:LeanSlides>/../Resources/assets"
  COMMAND "${CMAKE_COMMAND}" -E copy_if_different
          "${CMAKE_CURRENT_LIST_DIR}/LeanSlides.icns"
          "$<TARGET_FILE_DIR:LeanSlides>/../Resources/LeanSlides.icns"
  COMMAND "${CMAKE_COMMAND}" -E copy_if_different
          "${LEANSLIDES_ROOT}/LICENSE" "$<TARGET_FILE_DIR:LeanSlides>/../Resources/LICENSE.txt"
  COMMAND "${CMAKE_COMMAND}" -E copy_if_different
          "${LEANSLIDES_ROOT}/THIRD_PARTY_NOTICES.md"
          "$<TARGET_FILE_DIR:LeanSlides>/../Resources/THIRD_PARTY_NOTICES.md"
  COMMENT "Embedding the reader assets, icon, and licence notices"
  VERBATIM)

# The preview package: ad-hoc signed, not notarized, one universal ZIP with a
# .sha256 and a .metadata.json in release/ (macos/scripts/package-macos.sh).
add_custom_target(package_macos
  COMMAND bash "${CMAKE_CURRENT_LIST_DIR}/scripts/package-macos.sh"
          --app "$<TARGET_BUNDLE_DIR:LeanSlides>"
          --version "${PROJECT_VERSION}"
          --output "${LEANSLIDES_ROOT}/release"
          --sign ad-hoc
  DEPENDS LeanSlides
  COMMENT "Creating the ad-hoc signed universal preview package"
  VERBATIM)
