#!/usr/bin/env bash
# The emulator needs ~7.2 GB for userdata; a stock GitHub runner has ~6.5 GB free.
set -euo pipefail

sudo rm -rf /usr/share/dotnet /opt/ghc /usr/local/.ghcup /usr/local/share/boost /opt/hostedtoolcache/CodeQL /usr/share/swift
df -h /
