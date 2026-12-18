import { PlusIcon } from '@phosphor-icons/react/ssr';
import { platformCreateWorkspace } from './actions';
import { KindChoice } from './kind-choice';
import { Field } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

// J8 step 2: a workspace made for a customer; its owner is invited.
export function NewWorkspace() {
  return (
    <FormDialog
      trigger={
        <Button className="h-10.5 rounded-full px-5 pointer-coarse:h-11">
          <PlusIcon /> New workspace
        </Button>
      }
      icon={<PageIcon name="overview" className="size-8" />}
      title="New workspace"
      description="For a customer. Its owner gets an e-mail that invites them in."
      openParam="workspace"
      action={platformCreateWorkspace}
      submitLabel="Create workspace"
      successMessage="Created."
    >
      <Field name="name" label="Name">
        <Input name="name" required maxLength={80} placeholder="Riverside College" />
      </Field>
      <KindChoice value="individual" />
      <Field name="ownerEmail" label="Owner’s e-mail">
        <Input name="ownerEmail" type="email" required autoComplete="off" />
      </Field>
    </FormDialog>
  );
}
