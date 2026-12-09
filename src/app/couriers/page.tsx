import { redirect } from "next/navigation";

// Shipping services moved into Settings → Shipping settings.
export default async function CouriersPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  redirect(`/settings/shipping/services${msg ? `?msg=${encodeURIComponent(msg)}` : ""}`);
}
