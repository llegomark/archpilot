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
	blood test
	blood check
	blood lint
	blood build -o ./archpilot

# Explicitly opt in to the latest compiler and matching first-party packages.
update:
	blood update
	blood pkg update
	$(MAKE) verify
