cmake_minimum_required(VERSION 3.22)

# The macOS preview supports macOS 12 or later, as LeanDoc's does. The
# deployment target must be set before project(), or Xcode stamps the SDK's
# own version as the minimum; tests/hosts/check-macos-binary.sh checks it.
if(CMAKE_HOST_APPLE)
  if(NOT DEFINED CMAKE_OSX_DEPLOYMENT_TARGET OR
     CMAKE_OSX_DEPLOYMENT_TARGET STREQUAL "")
    set(CMAKE_OSX_DEPLOYMENT_TARGET "12.0" CACHE STRING
        "Oldest supported macOS release" FORCE)
  endif()
endif()

file(READ "${CMAKE_CURRENT_SOURCE_DIR}/package.json" LEANSLIDES_PACKAGE_JSON)
string(JSON LEANSLIDES_MANIFEST_VERSION GET "${LEANSLIDES_PACKAGE_JSON}" version)

# The static C and C++ runtimes keep LeanSlides.exe and leanslides-inspect.exe
# free of the Visual C++ Redistributable, as LeanMark and LeanDoc do. It is set
# before any target is created, so every target uses it;
# tests/hosts/check-imports.mjs checks the result in CI.
if(NOT DEFINED CMAKE_MSVC_RUNTIME_LIBRARY)
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

project(
  LeanSlides
  VERSION "${LEANSLIDES_MANIFEST_VERSION}"
  DESCRIPTION "A small, read-only offline viewer for PowerPoint presentations"
  HOMEPAGE_URL "https://abooodbah.github.io/leanslides/"
  LANGUAGES C CXX)

include(CTest)

# The portable core, leanslides-inspect, and the core tests build on every
# platform. The Windows host is added only on Windows, the macOS host only on
# Apple platforms.
add_subdirectory(src/core)
add_subdirectory(tools/inspect)
if(BUILD_TESTING)
  add_subdirectory(tests/core)
endif()

if(WIN32)
  include(cmake/Hosts.cmake)
elseif(APPLE)
  add_subdirectory(macos)
endif()
