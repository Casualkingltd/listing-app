"use client";
import { useRouter } from "next/navigation";

export function CategorySelect({ categories, value }: { categories: { id: number; name: string }[]; value: string }) {
  const router = useRouter();
  return (
    <select value={value} onChange={(e) => router.push(`/prompts?cat=${e.target.value}`)} style={{ maxWidth: 360 }}>
      {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      <option value="new">+ Add a new AI prompt</option>
    </select>
  );
}
