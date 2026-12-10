"use client";

import React from "react";
import { ChallengePointsOverview } from "@/components/admin/ChallengePointsOverview";

/** Challenge points for the whole cohort, in the Super Admin section. */
export default function SuperAdminChallengePointsPage() {
  return <ChallengePointsOverview section={{ label: "Super Admin", href: "/super-admin" }} />;
}
