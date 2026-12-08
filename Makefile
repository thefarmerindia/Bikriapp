# MyShop. `make help` lists targets.
.DEFAULT_GOAL := help
SHELL := /bin/bash

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
	  | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

## ---- prototype (frozen reference, npm-managed — do not add features here) ----

proto: ## Run the frozen single-store prototype (client + server)
	npm run dev

## ---- platform ----

up: ## Start Postgres + Redis
	@command -v docker >/dev/null || { echo "docker not installed — see docs/RUNBOOKS/local-setup.md"; exit 1; }
	docker compose -f infra/docker-compose.yml up -d
	@echo "postgres :5432  redis :6379"

down: ## Stop Postgres + Redis
	docker compose -f infra/docker-compose.yml down

dev: up ## Run the platform in watch mode
	pnpm turbo dev

verify: ## The one command that says whether the tree is good
	pnpm -r --if-present typecheck
	pnpm -r --if-present test
	@$(MAKE) --no-print-directory rls-audit
	@echo "OK"

rls-audit: ## Prove no table leaks across tenants. Needs a running database.
	@if [ -z "$$DATABASE_URL" ]; then \
	  echo ""; \
	  echo "  !! RLS AUDIT SKIPPED — DATABASE_URL is not set."; \
	  echo "  !! Tenant isolation is NOT verified. This is the one check that"; \
	  echo "  !! prevents a cross-customer data leak; a green build without it"; \
	  echo "  !! proves nothing about isolation."; \
	  echo "  !! Run 'make db' first. CI must set DATABASE_URL."; \
	  echo ""; \
	else \
	  pnpm --filter @myshop/tools rls-audit; \
	fi

db: ## Create the local database, migrate it, and prove isolation
	createdb myshop 2>/dev/null || true
	ADMIN_URL=postgres://$$(whoami)@localhost:5432/myshop; \
	DATABASE_URL=$$ADMIN_URL pnpm --filter @myshop/db exec tsx src/migrate.ts
	@echo ""
	@echo "Now run the audit as the APP role (never the owner — a superuser ignores RLS):"
	@echo "  DATABASE_URL=postgres://myshop_app@localhost:5432/myshop make rls-audit"

migrate: ## Apply database migrations
	pnpm --filter @myshop/db migrate

reset: ## Drop and rebuild the local database. Destroys local data.
	docker compose -f infra/docker-compose.yml down -v
	$(MAKE) up
	sleep 3
	$(MAKE) migrate

.PHONY: help proto up down dev verify migrate reset
