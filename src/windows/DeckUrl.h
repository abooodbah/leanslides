#pragma once

// The Windows host's deck addresses: https://app.leanslides.invalid/deck/...
// The parsing is shared with the macOS host in core/DeckUrl.h; see there for
// the addresses. Free of Windows headers so tests/hosts/HostLogicTests.cpp
// checks the parsing exactly as the host compiles it.

#include "core/DeckUrl.h"

#include <optional>
#include <string_view>

namespace leanslides::windows_host {

constexpr std::string_view kDeckPrefix = "https://app.leanslides.invalid/deck/";

using core::DeckRequest;
using core::DeckResource;
using core::IsCurrentDeckRequest;
using core::IsServableMediaType;
using core::ParseDeckNumber;
using core::PercentDecode;

inline std::optional<DeckRequest> ParseDeckUrl(std::string_view uri) {
    if (uri.size() > 2048 || uri.substr(0, kDeckPrefix.size()) != kDeckPrefix) {
        return std::nullopt;
    }
    return core::ParseDeckPath(uri.substr(kDeckPrefix.size()));
}

}  // namespace leanslides::windows_host
