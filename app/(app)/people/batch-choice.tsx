'use client';

import { useState } from 'react';
import { Choice } from '@/components/choice';

// M24: a student's batch and their section in it. The sections are the chosen batch's.
export function BatchChoice({
  batches,
  batchId,
  section,
}: {
  batches: { id: string; label: string; sections: string[] }[];
  batchId?: string;
  section?: string | null;
}) {
  const [chosen, setChosen] = useState(batchId ?? '');
  const sections = batches.find((batch) => batch.id === chosen)?.sections ?? [];
  return (
    <>
      <Choice
        name="intakeId"
        label="Batch"
        none="No batch"
        options={batches.map((batch) => ({ value: batch.id, label: batch.label }))}
        defaultValue={batchId ?? ''}
        onValueChange={setChosen}
      />
      {sections.length > 0 && (
        <Choice
          key={chosen}
          name="section"
          label="Section"
          none="None yet"
          options={sections.map((one) => ({ value: one, label: one }))}
          defaultValue={section && sections.includes(section) ? section : ''}
        />
      )}
    </>
  );
}
