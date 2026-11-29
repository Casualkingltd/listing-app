import { listAccounts } from "./products";
import { marketplaceLabel } from "./channels";

export function accountOptions() {
  return listAccounts(true).map((a) => ({ id: a.id, channel: a.channel, channelLabel: marketplaceLabel(a.channel), name: a.name, owner: a.owner_name ?? null }));
}
