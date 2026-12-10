"use client";

import React from "react";
import { ChallengePointsOverview } from "@/components/admin/ChallengePointsOverview";

/**
 * The same cohort view in the Management section. Admins record discounts and
 * answer "how many points do I have?", so they need the figures without a
 * super admin having to read them out.
 */
export default function AdminChallengePointsPage() {
  return <ChallengePointsOverview section={{ label: "Management", href: "/admin" }} />;
}
