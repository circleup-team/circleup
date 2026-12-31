import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button, Input, Spinner, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { GroupFormModal } from '../groups/GroupFormModal.tsx';
import { emitGroupListEvent } from '../groups/groupListEvents.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { InviteDto } from '../groups/types.ts';
import { extractInviteToken } from '../groups/validation.ts';
import { AppTour } from '../tour/index.ts';
import { AddFriendForm } from './AddFriendForm.tsx';
import { FriendSuggestions } from './FriendSuggestions.tsx';
import { createFriendsClient } from './friendsClient.ts';
import { afterOnboardingStep, endOnboarding, pendingOnboarding, type OnboardingStep } from './onboardingState.ts';
import type { FriendSuggestionDto } from './types.ts';
import './friends.css';

const NO_SUGGESTIONS = 'Add a friend by email or phone, or share your invite link.';

export interface OnboardingStepsProps {
  step: Exclude<OnboardingStep, 'tour'>;
  /** The number of steps; there is only one after an invite link. */
  steps: 1 | 2;
  onNext: () => void;
  onOpenGroup: (groupId: string) => void;
  onOpenInvite: (token: string) => void;
  initialSuggestions?: readonly FriendSuggestionDto[];
}

function FriendsStep({ onAsked, initial }: { onAsked: () => void; initial?: readonly FriendSuggestionDto[] }) {
  const { showNotice } = useToast();
  /** Shown when the browser does not let us copy. */
  const [link, setLink] = useState<string | null>(null);

  async function copyLink() {
    const address = `${window.location.origin}/register`;
    try {
      await navigator.clipboard.writeText(address);
      showNotice('Link copied');
    } catch {
      setLink(address);
    }
  }

  return (
    <>
      <AddFriendForm onSent={onAsked} />
      <FriendSuggestions empty={NO_SUGGESTIONS} onSent={onAsked} initial={initial} />
      <div>
        <Button variant="secondary" onClick={() => void copyLink()}>
          Copy invite link
        </Button>
        {link && <p className="cu-friends-note">{link}</p>}
      </div>
    </>
  );
}

function GroupStep({ onOpenGroup, onOpenInvite }: Pick<OnboardingStepsProps, 'onOpenGroup' | 'onOpenInvite'>) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [invites, setInvites] = useState<InviteDto[]>([]);

  useEffect(() => {
    let cancelled = false;
    client.listMyInvites(0, 20, 'PENDING').then(
      (page) => !cancelled && setInvites(page.content),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [client]);

  function join(event: FormEvent) {
    event.preventDefault();
    const token = extractInviteToken(code);
    if (token) onOpenInvite(token);
    else setProblem('Paste an invite link or code.');
  }

  return (
    <>
      {invites.length > 0 && (
        <section className="cu-friends-section" aria-labelledby="cu-onboarding-invites">
          <h2 id="cu-onboarding-invites">Your invites</h2>
          <ul className="cu-friends-list">
            {invites.map((invite) => (
              <li key={invite.id} className="cu-friends-row">
                <span className="cu-friends-open">
                  <span className="cu-friends-name">{invite.groupName}</span>
                </span>
                <Button variant="secondary" aria-label={`Open the invite to ${invite.groupName}`} onClick={() => onOpenInvite(invite.token)}>
                  Open
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <form className="cu-friends-add" onSubmit={join} noValidate>
        <Input
          label="Invite link or code"
          autoComplete="off"
          value={code}
          error={problem ?? undefined}
          onChange={(event) => {
            setCode(event.target.value);
            setProblem(null);
          }}
        />
        <Button type="submit" variant="secondary">
          Join
        </Button>
      </form>
      <Button fullWidth onClick={() => setCreating(true)}>
        Create a group
      </Button>
      <GroupFormModal
        open={creating}
        onClose={() => setCreating(false)}
        client={client}
        mode="create"
        onSaved={(group) => {
          emitGroupListEvent({ type: 'groups-changed' });
          onOpenGroup(group.id);
        }}
      />
    </>
  );
}

/** The steps themselves: a full page on phones, a panel in the middle on larger screens. */
export function OnboardingSteps({ step, steps, onNext, onOpenGroup, onOpenInvite, initialSuggestions }: OnboardingStepsProps) {
  const [asked, setAsked] = useState(false);
  const friends = step === 'friends';
  return (
    <main className="cu-onboarding">
      <section className="cu-onboarding-panel" aria-labelledby="cu-onboarding-title">
        <header className="cu-onboarding-head">
          {steps === 2 && <p>Step {friends ? 1 : 2} of 2</p>}
          <h1 id="cu-onboarding-title">{friends ? 'Find your friends' : 'Join or create a group'}</h1>
        </header>
        {friends ? (
          <FriendsStep onAsked={() => setAsked(true)} initial={initialSuggestions} />
        ) : (
          <GroupStep onOpenGroup={onOpenGroup} onOpenInvite={onOpenInvite} />
        )}
        <footer className="cu-onboarding-next">
          <Button variant={friends && asked ? 'primary' : 'ghost'} onClick={onNext}>
            {friends && asked ? 'Continue' : 'Skip'}
          </Button>
        </footer>
      </section>
    </main>
  );
}

export interface OnboardingPageProps {
  onNavigate: (path: string, options?: { replace?: boolean }) => void;
}

/** After signing up: the tour, then find friends, then a group. Shown once, which the server remembers. */
export function OnboardingPage({ onNavigate }: OnboardingPageProps) {
  const { authorizedFetch, user } = useAuth();
  const client = useMemo(() => createFriendsClient(authorizedFetch), [authorizedFetch]);
  const [pending] = useState(() => pendingOnboarding(user?.id));
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState<OnboardingStep>('tour');

  useEffect(() => {
    let cancelled = false;
    client.onboardingDone().then(
      (done) => {
        if (cancelled) return;
        if (done) {
          endOnboarding();
          onNavigate('/', { replace: true });
        } else setReady(true);
      },
      () => {
        // Nobody is held up by it.
        if (!cancelled) onNavigate('/', { replace: true });
      },
    );
    return () => {
      cancelled = true;
    };
    // Only when the page opens: finishing it changes the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  function finish(path: string) {
    endOnboarding();
    void client.finishOnboarding().catch(() => undefined);
    onNavigate(path, { replace: true });
  }

  const openGroup = (groupId: string) => finish(`/groups/${encodeURIComponent(groupId)}/chat`);

  if (!ready) {
    return (
      <main className="cu-onboarding">
        <Spinner size="md" label="Loading..." />
      </main>
    );
  }
  function next() {
    const after = afterOnboardingStep(step, pending);
    if ('step' in after) setStep(after.step);
    else finish(after.path);
  }

  if (step === 'tour') return <AppTour onDone={next} />;
  return (
    <OnboardingSteps
      step={step}
      steps={pending?.viaInvite ? 1 : 2}
      onNext={next}
      onOpenGroup={openGroup}
      onOpenInvite={(token) => finish(`/invites/${encodeURIComponent(token)}`)}
    />
  );
}
