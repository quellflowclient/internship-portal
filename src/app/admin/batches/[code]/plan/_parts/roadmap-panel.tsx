import { Drawer } from "@/components/drawer";
import { RoadmapJsonEditor } from "@/components/roadmap-json-editor";
import { EmptyState } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getBatchRoadmap } from "@/server/queries/roadmap";

/** Batch → Plan → ?roadmap=json: export this batch's roadmap as JSON or replace it (docs/22 §12.3). */
export async function RoadmapPanel({ batchId, batchCode, planHref }: { batchId: string; batchCode: string; planHref: string }) {
  const supabase = await createClient();
  const current = await getBatchRoadmap(supabase, batchId);
  return (
    <Drawer closeHref={planHref} title="Roadmap JSON" sub={`Batch ${batchCode}. Changes go to the draft; publish a new version after.`}>
      {current ? (
        <RoadmapJsonEditor
          target="batch"
          targetId={batchId}
          fileName={`${batchCode}-roadmap.json`}
          current={current}
          closeHref={planHref}
        />
      ) : (
        <EmptyState title="The roadmap could not be loaded">Reload the page. Only the Quellflow team can open this.</EmptyState>
      )}
    </Drawer>
  );
}
