"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Loading } from "@/components/ui";
import { useProfile } from "@/lib/hooks";

export default function MyProfile() {
  const { profile } = useProfile(); const router = useRouter();
  useEffect(() => { router.replace(`/u/${profile.id}`); }, [profile.id]);
  return <Loading />;
}
