"use client"

import { createContext, useContext, type ReactNode } from "react"
import {
  can,
  canMutate as canMutateTier,
  type AccessContext,
  type AccessSide,
  type AccessTier,
  type Permission,
} from "@/lib/auth/permissions"

const Ctx = createContext<AccessContext>({ tier: "user", side: "facility" })

export function AccessProvider({
  tier,
  side,
  children,
}: {
  tier: AccessTier
  side: AccessSide
  children: ReactNode
}) {
  return <Ctx.Provider value={{ tier, side }}>{children}</Ctx.Provider>
}

export function useAccessContext(): AccessContext {
  return useContext(Ctx)
}

export function useAccessTier(): AccessTier {
  return useContext(Ctx).tier
}

export function useCan(perm: Permission): boolean {
  return can(perm, useContext(Ctx))
}

export function useCanMutate(): boolean {
  return canMutateTier(useContext(Ctx).tier)
}
