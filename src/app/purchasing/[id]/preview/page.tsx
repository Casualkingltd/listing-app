import { redirect } from "next/navigation";

/** The message is on the purchase order itself now. Old links still work. */
export default async function PreviewPage({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/purchasing/${Number((await params).id)}`);
}
