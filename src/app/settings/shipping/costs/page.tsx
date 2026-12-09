import { PostageForm } from "@/components/PostageForm";
import { ShippingSettingsNav } from "@/components/ShippingSettingsNav";

export const dynamic = "force-dynamic";

export default async function CostsPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  return (
    <>
      <ShippingSettingsNav current="/settings/shipping/costs" />
      {saved && <p className="ok">Postage costs saved.</p>}
      <PostageForm back="settings" />
    </>
  );
}
