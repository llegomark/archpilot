# The official installer keeps its current default compiler here.
export PATH := $(HOME)/.blood/bin:$(PATH)

# Optional extracted Arch toolchain for machines without a system Clang.
local_clang := $(CURDIR)/.setup/clang/usr
ifneq ($(wildcard $(local_clang)/bin/clang),)
ifeq ($(shell command -v clang),)
export BLOOD_CC ?= $(local_clang)/bin/clang
export LD_LIBRARY_PATH := $(local_clang)/lib$(if $(LD_LIBRARY_PATH),:$(LD_LIBRARY_PATH))
endif
endif

.PHONY: build run verify update

build:
	blood build -o ./archpilot

run: build
	./archpilot

verify:
	blood test $(BLOOD_FLAGS)
	blood check $(BLOOD_FLAGS)
	blood lint $(BLOOD_FLAGS)
	blood build $(BLOOD_FLAGS) -o ./archpilot

# Keep the project pin if the default compiler is still older after the update.
update:
	blood update
	@pinned=$$(awk -F'"' '/^[[:space:]]*toolchain:/ { print $$2 }' package.blood); \
	installed=$$(BLOOD_TOOLCHAIN=local blood --version | cut -d ' ' -f 2); \
	blood toolchain use "$$(printf '%s\n' "$$pinned" "$$installed" | sort -V | tail -n 1)"
	blood pkg update
	$(MAKE) verify

PREFIX ?= /usr/local
VERSION := $(shell awk -F'"' '/^[[:space:]]*version:/ { print $$2 }' package.blood)
NAME := archpilot-$(VERSION)
DIST := dist/$(NAME).tar.gz
PORTABLE := $(NAME)-linux-x86_64
ASSETS := web/index.html web/app.js web/panels.js web/app.css web/inter.woff2 web/*.svg
TAR_FLAGS := --format=gnu --sort=name --mode=u+rwX,go+rX,go-w --owner=0 --group=0 --numeric-owner --mtime=@$${SOURCE_DATE_EPOCH:-0}

.PHONY: install dist package smoke browser-test
install:
	install -Dm755 archpilot "$(DESTDIR)$(PREFIX)/bin/archpilot"
	install -Dm644 -t "$(DESTDIR)$(PREFIX)/share/archpilot/web" $(ASSETS)
	install -Dm644 -t "$(DESTDIR)$(PREFIX)/share/licenses/archpilot" LICENSE licenses/*.txt
	install -Dm644 -t "$(DESTDIR)$(PREFIX)/share/licenses/archpilot/blood" licenses/blood/*
	install -Dm644 -t "$(DESTDIR)$(PREFIX)/share/doc/archpilot" README.md

dist:
	mkdir -p dist
	tar $(TAR_FLAGS) \
		--transform='s,^,$(NAME)/,' -czf $(DIST) \
		*.blood package.lock Makefile README.md LICENSE SECURITY.md AGENTS.md licenses web docs tests packaging
	sed -e "s/@VERSION@/$(VERSION)/g" -e "s/@SHA256@/$$(sha256sum $(DIST) | cut -d' ' -f1)/" \
		packaging/PKGBUILD.in > dist/PKGBUILD

# Create only the three distributable files listed in the checksum manifest.
# A local makepkg archive can include host-specific .BUILDINFO metadata.
.PHONY: release
release: export LC_ALL = C
release: export BLOOD_CPU = generic
release: BLOOD_FLAGS = --frozen
release: verify dist
	test "$$(uname -sm)" = "Linux x86_64"
	tar $(TAR_FLAGS) --transform='s,^,$(PORTABLE)/,' -czf dist/$(PORTABLE).tar.gz \
		archpilot $(ASSETS) LICENSE licenses README.md SECURITY.md
	cd dist && sha256sum $(NAME).tar.gz $(PORTABLE).tar.gz PKGBUILD > SHA256SUMS
	@set -eu; stage=$$(mktemp -d); trap 'rm -rf -- "$$stage"' EXIT; \
		tar -xf dist/$(PORTABLE).tar.gz -C "$$stage"; \
		python3 tests/smoke.py "$$stage/$(PORTABLE)/archpilot"

package: dist
	cd dist && makepkg --clean

smoke: build
	python3 tests/smoke.py

browser-test:
	node tests/browser.cjs
