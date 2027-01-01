# Zola Makefile

# Variables
ZOLA := zola
SRC_DIR := public
TARGET_HOST := karan@$(SERVER_IP)
TARGET_DIR := /home/karan/mrkaran-dev/public

# Default target
all: build

# Check if SERVER_IP is set
check-env:
ifndef SERVER_IP
	$(error SERVER_IP is undefined. Use `make deploy SERVER_IP=your.ip.here` or export it as environment variable.)
endif

# Serve the site using zola (includes drafts for local preview)
preview:
	$(ZOLA) serve --drafts

# Generate OG images for posts without custom images
og-images:
	@uv run scripts/generate_og_images.py

# Build the site using zola
build: og-images
	$(ZOLA) build

# Deploy the site using rsync
deploy: check-env build
	rsync -avz --delete $(SRC_DIR)/ $(TARGET_HOST):$(TARGET_DIR)

# Git commit and push
push:
	git add --all
	git commit -m "automated push"
	git push origin main

# Pick the projects worth showing and their stars from GitHub
projects:
	@uv run scripts/fetch_all_github_projects.py

.PHONY: all preview build deploy check-env push projects og-images
