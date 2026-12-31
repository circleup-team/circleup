import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../components/ui/index.ts';
import {
  ChatBar,
  Face,
  Field,
  Heading,
  Key,
  MapView,
  MessageBox,
  Phone,
  Pop,
  Two,
  Typed,
} from './parts.tsx';
import { PEOPLE, press } from './press.ts';

/* The clips themselves. Each is drawn for the beat {@code at}; its last beat shows the result. */

export interface SceneProps {
  at: number;
}

const { asha, ravi, meera, arjun } = PEOPLE;
const EVERYONE = [asha, ravi, meera, arjun] as const;

// ---------- Friends ----------

function Contactable({ name }: { name: string }) {
  return (
    <div className="cu-tour-row">
      <Face name={name} size={32} />
      <Two title={name} note="Friend" />
      <Icon name="chat" size={17} />
      <Icon name="phone" size={17} />
    </div>
  );
}

export function AddFriendScene({ at }: SceneProps) {
  return (
    <Phone bar={<Heading>Friends</Heading>}>
      <Field label="Email or phone number" pressed={at === 0}>
        {at === 1 && <Typed>asha@example.com</Typed>}
        {at === 2 && 'asha@example.com'}
      </Field>
      <Key pressed={at === 2}>Send request</Key>
      {at === 3 && (
        <Pop className="cu-tour-row">
          <Face name={asha} size={32} />
          <Two title="asha@example.com" note="Request sent" />
        </Pop>
      )}
      {at > 3 && (
        <Pop>
          <Contactable name={asha} />
        </Pop>
      )}
    </Phone>
  );
}

export function AnswerRequestScene({ at }: SceneProps) {
  return (
    <Phone bar={<Heading>Friends</Heading>}>
      <div className="cu-tour-tabs">
        <span className={at === 0 || at === 3 ? 'cu-tour-tab-on' : undefined}>Friends</span>
        <span className={at === 1 || at === 2 ? 'cu-tour-tab-on' : undefined} {...press(at === 0)}>
          Pending
        </span>
      </div>
      {(at === 1 || at === 2) && (
        <Pop className="cu-tour-stack">
          <div className="cu-tour-row">
            <Face name={ravi} size={32} />
            <Two title={ravi} note="Wants to be friends" />
          </div>
          <div className="cu-tour-pair">
            <Key plain>Decline</Key>
            <Key pressed={at === 2}>Accept</Key>
          </div>
        </Pop>
      )}
      {(at === 0 || at === 3) && <Contactable name={asha} />}
      {at === 3 && (
        <Pop>
          <Contactable name={ravi} />
        </Pop>
      )}
    </Phone>
  );
}

export function MessageFriendScene({ at }: SceneProps) {
  if (at < 1) {
    return (
      <Phone bar={<Heading>Friends</Heading>}>
        <div className="cu-tour-profile">
          <Face name={asha} size={64} />
          <strong>{asha}</strong>
        </div>
        <div className="cu-tour-three">
          <Tool icon="chat" label="Message" pressed />
          <Tool icon="phone" label="Call" />
          <Tool icon="video" label="Video" />
        </div>
      </Phone>
    );
  }
  return (
    <Phone
      bar={
        <>
          <Face name={asha} size={26} />
          <Two title={asha} note="online" />
          <Icon name="video" size={16} />
          <span {...press(at === 3)}>
            <Icon name="phone" size={16} />
          </span>
        </>
      }
    >
      {at < 4 && <Pop className="cu-tour-said cu-tour-said-own">See you on Saturday?</Pop>}
      {at > 1 && at < 4 && <Pop className="cu-tour-said">Yes, call me</Pop>}
      {at === 4 && (
        <Pop className="cu-tour-profile cu-tour-calling">
          <Face name={asha} size={64} />
          <strong>{asha}</strong>
          <small>Ringing…</small>
        </Pop>
      )}
      {at < 4 && <MessageBox />}
    </Phone>
  );
}

function Tool({ icon, label, pressed = false }: { icon: IconName; label: string; pressed?: boolean }) {
  return (
    <span className="cu-tour-tool" {...press(pressed)}>
      <Icon name={icon} size={18} />
      <small>{label}</small>
    </span>
  );
}

function Choice({ on, children, pressed = false }: { on: boolean; children: string; pressed?: boolean }) {
  return (
    <span className="cu-tour-choice" {...press(pressed)}>
      <span className={on ? 'cu-tour-radio cu-tour-radio-on' : 'cu-tour-radio'} />
      {children}
    </span>
  );
}

export function ReachScene({ at }: SceneProps) {
  const messages = at > 0;
  const calls = at > 1;
  return (
    <Phone bar={<Heading>Privacy and Security</Heading>}>
      <strong className="cu-tour-title">Who can message me</strong>
      <Choice on={false}>Everyone</Choice>
      <Choice on={!messages}>Friends and people in my groups</Choice>
      <Choice on={messages} pressed={at === 0}>
        Friends only
      </Choice>
      <strong className="cu-tour-title">Who can call me</strong>
      <Choice on={false}>Everyone</Choice>
      <Choice on={!calls}>Friends and people in my groups</Choice>
      <Choice on={calls} pressed={at === 1}>
        Friends only
      </Choice>
    </Phone>
  );
}

// ---------- Groups ----------

export function JoinGroupScene({ at }: SceneProps) {
  if (at > 1) {
    return (
      <Phone bar={<ChatBar />}>
        <Pop className="cu-tour-note">You joined the group</Pop>
        {at > 2 && <Pop className="cu-tour-said">Welcome! We leave on Friday.</Pop>}
        <MessageBox />
      </Phone>
    );
  }
  return (
    <Phone bar={<Heading>Invites</Heading>}>
      <div className="cu-tour-profile">
        <Face name="Goa Trip" size={56} />
        <strong>Goa Trip</strong>
        <small>{asha} invited you</small>
      </div>
      <div className="cu-tour-faces">
        {EVERYONE.map((name) => (
          <Face key={name} name={name} />
        ))}
      </div>
      <Key pressed={at === 1}>Accept invite</Key>
    </Phone>
  );
}

export function NewGroupScene({ at }: SceneProps) {
  if (at > 2) {
    return (
      <Phone
        bar={
          <>
            <Face name="Book Club" size={26} />
            <Two title="Book Club" note="1 member" />
          </>
        }
      >
        <Pop className="cu-tour-note">You created the group</Pop>
        <MessageBox />
      </Phone>
    );
  }
  return (
    <Phone bar={<Heading>New group</Heading>}>
      <Field label="Group name" pressed={at === 0}>
        {at === 1 && <Typed>Book Club</Typed>}
        {at === 2 && 'Book Club'}
      </Field>
      <Key pressed={at === 2}>Create group</Key>
    </Phone>
  );
}

export function InvitePeopleScene({ at }: SceneProps) {
  return (
    <Phone
      bar={
        <>
          <Face name="Book Club" size={26} />
          <Two title="Book Club" note={at > 2 ? '3 members' : '1 member'} />
        </>
      }
    >
      <div className="cu-tour-card cu-tour-wide">
        <Two title="Invite people" note="Share a link, or add people yourself." />
        <div className="cu-tour-pair">
          <Key pressed={at === 0}>Copy link</Key>
          <Key plain pressed={at === 2}>
            Add members
          </Key>
        </div>
      </div>
      {at === 1 && <Pop className="cu-tour-note">Link copied</Pop>}
      {at > 2 && (
        <Pop className="cu-tour-stack">
          {[meera, arjun].map((name) => (
            <div key={name} className="cu-tour-row">
              <Face name={name} />
              <Two title={name} note="Member" />
            </div>
          ))}
        </Pop>
      )}
    </Phone>
  );
}

// ---------- Events ----------

function EventCard({ counts, children }: { counts: string; children?: ReactNode }) {
  return (
    <div className="cu-tour-card cu-tour-wide">
      <div className="cu-tour-row">
        <span className="cu-tour-date">
          <small>SAT</small>
          <strong>17</strong>
        </span>
        <Two title="Beach day" note="10:00 AM" />
      </div>
      <small>{counts}</small>
      {children}
    </div>
  );
}

export function NewEventScene({ at }: SceneProps) {
  if (at === 2 || at === 3) {
    return (
      <Phone bar={<Heading>New event</Heading>}>
        <Field label="Title">{at === 2 ? <Typed>Beach day</Typed> : 'Beach day'}</Field>
        <Field label="Starts">{at === 3 && 'Sat 17, 10:00 AM'}</Field>
        <Key pressed={at === 3}>Create event</Key>
      </Phone>
    );
  }
  return (
    <Phone bar={<ChatBar />}>
      {at < 2 && <div className="cu-tour-said">Shall we go to the beach?</div>}
      {at > 3 && (
        <Pop>
          <EventCard counts="0 going">
            <Answers />
          </EventCard>
        </Pop>
      )}
      <MessageBox clip={at === 0} choose={at === 1 ? 'Event' : undefined} />
    </Phone>
  );
}

const ANSWERS = ['Going', 'Maybe', "Can't go"] as const;
type Answer = (typeof ANSWERS)[number];

function Answers({ mine, pressing }: { mine?: Answer; pressing?: Answer }) {
  return (
    <div className="cu-tour-three">
      {ANSWERS.map((answer) => (
        <span
          key={answer}
          className={answer === mine ? 'cu-tour-answer cu-tour-answer-on' : 'cu-tour-answer'}
          {...press(answer === pressing)}
        >
          {answer}
        </span>
      ))}
    </div>
  );
}

export function RsvpScene({ at }: SceneProps) {
  const beats: readonly { counts: string; mine?: Answer; pressing?: Answer }[] = [
    { counts: '2 going', pressing: 'Going' },
    { counts: '3 going', mine: 'Going' },
    { counts: '3 going', mine: 'Going', pressing: 'Maybe' },
    { counts: '2 going · 1 maybe', mine: 'Maybe' },
  ];
  const { counts, mine, pressing } = beats[at]!;
  return (
    <Phone bar={<ChatBar />}>
      <EventCard counts={counts}>
        <Answers mine={mine} pressing={pressing} />
      </EventCard>
      <MessageBox />
    </Phone>
  );
}

export function WhoIsComingScene({ at }: SceneProps) {
  if (at === 0) {
    return (
      <Phone bar={<ChatBar />}>
        <EventCard counts="2 going · 1 maybe · 1 can't go">
          <Key plain pressed>
            Open event
          </Key>
        </EventCard>
        <MessageBox />
      </Phone>
    );
  }
  const answers: readonly [string, Answer][] = [
    [asha, 'Going'],
    [ravi, 'Going'],
    [meera, 'Maybe'],
    [arjun, "Can't go"],
  ];
  return (
    <Phone bar={<Heading>Beach day</Heading>}>
      <strong className="cu-tour-title">Who&apos;s coming</strong>
      {answers.slice(0, at).map(([name, answer]) => (
        <Pop key={name} className="cu-tour-row">
          <Face name={name} />
          <Two title={name} />
          <small>{answer}</small>
        </Pop>
      ))}
    </Phone>
  );
}

export function EventPlaceScene({ at }: SceneProps) {
  if (at > 2) {
    return (
      <Phone bar={<ChatBar />}>
        <Pop>
          <EventCard counts="0 going">
            <span className="cu-tour-place" {...press(at === 3)}>
              <Icon name="pin" size={16} />
              <Two title="Baga Beach" note="Get directions" />
            </span>
          </EventCard>
        </Pop>
        {at > 3 && (
          <Pop>
            <MapView small x={64} y={66} />
          </Pop>
        )}
      </Phone>
    );
  }
  return (
    <Phone bar={<Heading>New event</Heading>}>
      <Field label="Location (optional)" pressed={at === 0}>
        {at === 1 && <Typed>Baga Beach</Typed>}
        {at === 2 && 'Baga Beach'}
      </Field>
      <MapView small x={at === 0 ? 50 : 64} y={at === 0 ? 40 : 66} />
      <Key pressed={at === 2}>Create event</Key>
    </Phone>
  );
}

export function ReminderScene({ at }: SceneProps) {
  if (at > 2) {
    return (
      <Phone bar={<Heading>Notifications</Heading>}>
        <Pop className="cu-tour-card cu-tour-wide">
          <div className="cu-tour-row">
            <Icon name="bell" size={20} />
            <Two title="Beach day" note="Starts in 1 hour" />
          </div>
        </Pop>
      </Phone>
    );
  }
  return (
    <Phone bar={<Heading>Beach day</Heading>}>
      <strong className="cu-tour-title">Reminders</strong>
      <Field label="Add a reminder">1 hour before</Field>
      <Key plain pressed={at === 0}>
        Add reminder
      </Key>
      {at > 0 && (
        <Pop className="cu-tour-row">
          <Icon name="bell" size={18} />
          <Two title="1 hour before" note="Sat 17, 9:00 AM" />
          <small>Scheduled</small>
        </Pop>
      )}
    </Phone>
  );
}

// ---------- Location ----------

function LocationOption({ icon, title, note, on, pressed = false }: {
  icon: IconName;
  title: string;
  note: string;
  on: boolean;
  pressed?: boolean;
}) {
  return (
    <div className={on ? 'cu-tour-row cu-tour-option cu-tour-option-on' : 'cu-tour-row cu-tour-option'} {...press(pressed)}>
      <Icon name={icon} size={18} />
      <Two title={title} note={note} />
    </div>
  );
}

function LocationCard({ note, x, y }: { note: string; x?: number; y?: number }) {
  return (
    <div className="cu-tour-card cu-tour-wide cu-tour-map-card">
      <MapView x={x} y={y} />
      <small>{note}</small>
    </div>
  );
}

export function LocationScene({ at }: SceneProps) {
  if (at === 2) {
    return (
      <Phone bar={<Heading>Location</Heading>}>
        <MapView small />
        <LocationOption icon="pin" title="Send My Current Location" note="Where you are now" on />
        <LocationOption icon="globe" title="Share My Live Location" note="Follows you in the chat" on={false} />
        <Key pressed>Send</Key>
      </Phone>
    );
  }
  return (
    <Phone bar={<ChatBar />}>
      {at < 2 && <div className="cu-tour-said">Where are you?</div>}
      {at > 2 && (
        <Pop>
          <LocationCard note="Location" />
        </Pop>
      )}
      <MessageBox clip={at === 0} choose={at === 1 ? 'Location' : undefined} />
    </Phone>
  );
}

export function CurrentLocationScene({ at }: SceneProps) {
  if (at < 2) {
    return (
      <Phone bar={<Heading>Location</Heading>}>
        <MapView small />
        <LocationOption icon="pin" title="Send My Current Location" note="Where you are now" on={at > 0} pressed={at === 0} />
        <LocationOption icon="globe" title="Share My Live Location" note="Follows you in the chat" on={false} />
        <Key pressed={at === 1}>Send</Key>
      </Phone>
    );
  }
  return (
    <Phone bar={<ChatBar />}>
      <Pop>
        <LocationCard note="Location, sent once" />
      </Pop>
      {at > 2 && <Pop className="cu-tour-said">Found you, coming!</Pop>}
      <MessageBox />
    </Phone>
  );
}

export function LiveLocationScene({ at }: SceneProps) {
  if (at < 3) {
    return (
      <Phone bar={<Heading>Location</Heading>}>
        <MapView small />
        <LocationOption icon="globe" title="Share My Live Location" note="Follows you in the chat" on={at > 0} pressed={at === 0} />
        <div className="cu-tour-three">
          {['15 min', '1 hour', '8 hours'].map((time) => {
            const on = time === (at > 1 ? '1 hour' : '15 min');
            return (
              <span
                key={time}
                className={on ? 'cu-tour-answer cu-tour-answer-on' : 'cu-tour-answer'}
                {...press(at === 1 && time === '1 hour')}
              >
                {time}
              </span>
            );
          })}
        </div>
        <Key pressed={at === 2}>Share</Key>
      </Phone>
    );
  }
  const road = [
    [18, 66],
    [35, 52],
    [65, 68],
    [88, 46],
  ] as const;
  const [x, y] = road[at - 3]!;
  return (
    <Phone bar={<ChatBar />}>
      <LocationCard note={`Live Location, ${60 - (at - 3)} min left`} x={x} y={y} />
      <MessageBox />
    </Phone>
  );
}

export function StopSharingScene({ at }: SceneProps) {
  return (
    <Phone bar={<ChatBar />}>
      {at < 2 && (
        <div className="cu-tour-live">
          <Icon name="pin" size={16} />
          <Two title="Live Location" note={at === 0 ? 'You · 42 min left' : 'You · 41 min left'} />
          <span className="cu-tour-clip" {...press(at === 1)}>
            <Icon name="close" size={16} />
          </span>
        </div>
      )}
      <LocationCard note={at < 2 ? 'Live Location' : 'Live location ended'} x={65} y={68} />
      <MessageBox />
    </Phone>
  );
}

export function OtherPlaceScene({ at }: SceneProps) {
  if (at > 3) {
    return (
      <Phone bar={<ChatBar />}>
        <Pop>
          <LocationCard note="Baga Beach" x={30} y={30} />
        </Pop>
        <MessageBox />
      </Phone>
    );
  }
  return (
    <Phone bar={<Heading>Location</Heading>}>
      <Field pressed={at === 0}>
        {at === 0 && <small>Search for a place</small>}
        {at === 1 && <Typed>Baga Beach</Typed>}
        {at > 1 && 'Baga Beach'}
      </Field>
      <MapView small x={at > 2 ? 30 : 50} y={at > 2 ? 30 : 50} />
      {at > 1 && (
        <Pop>
          <LocationOption icon="pin" title="Baga Beach" note="Goa" on={at > 2} pressed={at === 2} />
        </Pop>
      )}
      <Key pressed={at === 3}>Send</Key>
    </Phone>
  );
}

// ---------- Expenses ----------

type Mode = 'Evenly' | 'Amounts' | 'Shares' | 'Percent';

const MODES: readonly [Mode, ReactNode][] = [
  ['Evenly', <Icon key="evenly" name="users" size={16} />],
  ['Amounts', '123'],
  ['Shares', <Icon key="shares" name="pie" size={16} />],
  ['Percent', '%'],
];

function SplitSheet({ mode, pressing, children, send = false }: {
  mode: Mode;
  pressing?: Mode;
  children: ReactNode;
  send?: boolean;
}) {
  return (
    <Phone bar={<Heading>Split expense</Heading>}>
      <div className="cu-tour-sum">
        <strong>Dinner</strong>
        <strong className="cu-tour-amount">₹1,200</strong>
      </div>
      <div className="cu-tour-modes">
        {MODES.map(([name, mark]) => (
          <span key={name} className={name === mode ? 'cu-tour-mode-on' : undefined} {...press(name === pressing)}>
            <span>{mark}</span>
            <small>{name}</small>
          </span>
        ))}
      </div>
      <div className="cu-tour-parts">{children}</div>
      <Key pressed={send}>Send request</Key>
    </Phone>
  );
}

function Part({ name, note, off = false, children }: { name: string; note?: string; off?: boolean; children?: ReactNode }) {
  return (
    <div className={off ? 'cu-tour-row cu-tour-off' : 'cu-tour-row'}>
      <Face name={name} size={24} />
      <Two title={name} note={note} />
      {children}
    </div>
  );
}

function ExpenseCard({ paid, own = false, pressed = false }: { paid: number; own?: boolean; pressed?: boolean }) {
  return (
    <div className="cu-tour-card cu-tour-wide">
      <div className="cu-tour-sum">
        <strong>Dinner</strong>
        <strong>₹1,200</strong>
      </div>
      <span className="cu-tour-paid">
        <span style={{ width: `${paid * 25}%` }} />
      </span>
      <div className="cu-tour-sum">
        <small>{paid} of 4 paid</small>
        <small>{paid === 4 ? 'All paid' : `₹${(4 - paid) * 300} left`}</small>
      </div>
      {own ? (
        <small>Paid by you, split equally</small>
      ) : paid === 1 ? (
        <Key pressed={pressed}>Pay ₹300</Key>
      ) : (
        <small>You have paid your share</small>
      )}
    </div>
  );
}

export function SplitExpenseScene({ at }: SceneProps) {
  if (at === 2) {
    return (
      <Phone bar={<Heading>Split expense</Heading>}>
        <div className="cu-tour-profile">
          <small>Enter amount to split</small>
          <strong className="cu-tour-big">
            <Typed>₹1200</Typed>
          </strong>
        </div>
        <Key>Next</Key>
      </Phone>
    );
  }
  if (at === 3) {
    return (
      <SplitSheet mode="Evenly" send>
        {EVERYONE.map((name) => (
          <Part key={name} name={name}>
            <strong>₹300</strong>
          </Part>
        ))}
      </SplitSheet>
    );
  }
  return (
    <Phone bar={<ChatBar />}>
      {at < 2 && <div className="cu-tour-said">What do I owe you for dinner?</div>}
      {at > 3 && (
        <Pop>
          <ExpenseCard paid={1} own />
        </Pop>
      )}
      <MessageBox clip={at === 0} choose={at === 1 ? 'Split expense' : undefined} />
    </Phone>
  );
}

export function SplitEvenlyScene({ at }: SceneProps) {
  const without = at > 1;
  return (
    <SplitSheet mode="Evenly">
      {EVERYONE.map((name) => {
        const out = without && name === arjun;
        return (
          <Part key={name} name={name} off={out}>
            <strong>{out ? '' : without ? '₹400' : '₹300'}</strong>
            <span className={out ? 'cu-tour-tick' : 'cu-tour-tick cu-tour-tick-on'} {...press(at === 1 && name === arjun)}>
              {!out && <Icon name="check" size={11} />}
            </span>
          </Part>
        );
      })}
    </SplitSheet>
  );
}

const PERCENTAGES = [40, 30, 20, 10] as const;

export function SplitPercentScene({ at }: SceneProps) {
  // Three are typed, the last one follows from them.
  const filled = at - 1;
  return (
    <SplitSheet mode={at === 0 ? 'Evenly' : 'Percent'} pressing={at === 0 ? 'Percent' : undefined}>
      {EVERYONE.map((name, index) => {
        const percent = PERCENTAGES[index]!;
        const known = index < filled || filled === 3;
        return (
          <Part key={name} name={name} note={known ? `₹${percent * 12}` : undefined}>
            {at === 0 ? <strong>₹300</strong> : <span className="cu-tour-value">{known ? percent : 0} %</span>}
          </Part>
        );
      })}
    </SplitSheet>
  );
}

export function SplitSharesScene({ at }: SceneProps) {
  // 1,200 between 4, then 5, then 6 shares.
  const mine = Math.max(1, Math.min(3, at));
  const each = 1200 / (mine + 3);
  return (
    <SplitSheet mode={at === 0 ? 'Evenly' : 'Shares'} pressing={at === 0 ? 'Shares' : undefined}>
      {EVERYONE.map((name) => {
        const count = name === asha ? mine : 1;
        return (
          <Part key={name} name={name} note={at === 0 ? undefined : `₹${count * each}`}>
            {at === 0 ? (
              <strong>₹300</strong>
            ) : (
              <span className="cu-tour-stepper">
                <span>−</span>
                <strong>{count}</strong>
                <span {...press((at === 1 || at === 2) && name === asha)}>+</span>
              </span>
            )}
          </Part>
        );
      })}
    </SplitSheet>
  );
}

const AMOUNTS = [500, 300, 250, 150] as const;

export function SplitAmountsScene({ at }: SceneProps) {
  const filled = at - 1;
  return (
    <SplitSheet mode={at === 0 ? 'Evenly' : 'Amounts'} pressing={at === 0 ? 'Amounts' : undefined}>
      {EVERYONE.map((name, index) => (
        <Part key={name} name={name}>
          {at === 0 ? (
            <strong>₹300</strong>
          ) : (
            <span className={index === 3 ? 'cu-tour-value cu-tour-rest' : 'cu-tour-value'}>
              ₹{index < filled || filled === 3 ? AMOUNTS[index] : 0}
            </span>
          )}
        </Part>
      ))}
    </SplitSheet>
  );
}

export function PayShareScene({ at }: SceneProps) {
  return (
    <Phone bar={<ChatBar />}>
      <ExpenseCard paid={at === 0 ? 1 : at + 1} pressed={at === 0} />
      <MessageBox />
    </Phone>
  );
}
