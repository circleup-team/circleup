import type { ReactNode } from 'react';
import { Avatar, Icon, type IconName } from '../../components/ui/index.ts';

/* Small drawings of our own screens. They are pictures: hidden from screen readers and not clickable. */

function Phone({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  return (
    <div className="cu-tour-phone">
      <div className="cu-tour-bar">{bar}</div>
      <div className="cu-tour-screen">{children}</div>
    </div>
  );
}

function ChatBar() {
  return (
    <>
      <Avatar id="tour-goa" name="Goa Trip" size={26} />
      <span className="cu-tour-two">
        <strong>Goa Trip</strong>
        <small>4 members</small>
      </span>
    </>
  );
}

/** The spot to press. */
function Tap() {
  return <span className="cu-tour-tap" />;
}

function PaperClipMenu({ chosen }: { chosen: 'Location' | 'Event' | 'Split expense' }) {
  const items: [IconName, string][] = [
    ['pin', 'Location'],
    ['receipt', 'Split expense'],
    ['calendar', 'Event'],
  ];
  return (
    <div className="cu-tour-foot">
      <div className="cu-tour-menu">
        {items.map(([icon, label]) => (
          <span key={label} className={label === chosen ? 'cu-tour-item cu-tour-item-on' : 'cu-tour-item'}>
            <Icon name={icon} size={15} />
            {label}
            {label === chosen && <Tap />}
          </span>
        ))}
      </div>
      <div className="cu-tour-write">
        <span>Message</span>
        <Icon name="attach" size={15} />
      </div>
    </div>
  );
}

export function FriendsScene() {
  return (
    <Phone bar={<strong>Friends</strong>}>
      <div className="cu-tour-field">asha@example.com</div>
      <span className="cu-tour-btn">
        Send request
        <Tap />
      </span>
      {[
        ['Ravi Kumar', 'Goa Trip'],
        ['Meera Nair', 'Book Club'],
        ['Arjun Das', 'Goa Trip'],
      ].map(([name, group]) => (
        <div key={name} className="cu-tour-row">
          <Avatar id={`tour-${name}`} name={name!} size={30} />
          <span className="cu-tour-two">
            <strong>{name}</strong>
            <small>{group}</small>
          </span>
          <span className="cu-tour-btn-plain">Add</span>
        </div>
      ))}
    </Phone>
  );
}

export function GroupScene() {
  return (
    <Phone bar={<strong>Join a group</strong>}>
      <div className="cu-tour-row">
        <Avatar id="tour-goa" name="Goa Trip" size={40} />
        <span className="cu-tour-two">
          <strong>Goa Trip</strong>
          <small>Asha invited you</small>
        </span>
      </div>
      <div className="cu-tour-faces">
        {['Asha Menon', 'Ravi Kumar', 'Meera Nair', 'Arjun Das'].map((name) => (
          <Avatar key={name} id={`tour-${name}`} name={name} size={30} />
        ))}
      </div>
      <span className="cu-tour-btn">
        Accept invite
        <Tap />
      </span>
      <span className="cu-tour-btn-plain">New group</span>
    </Phone>
  );
}

export function EventScene() {
  return (
    <Phone bar={<ChatBar />}>
      <div className="cu-tour-card cu-tour-event">
        <span className="cu-tour-date">
          <small>SAT</small>
          <strong>17</strong>
        </span>
        <span className="cu-tour-two">
          <strong>Beach day</strong>
          <small>10:00 AM, 3 going</small>
        </span>
      </div>
      <PaperClipMenu chosen="Event" />
    </Phone>
  );
}

export function LocationScene() {
  return (
    <Phone bar={<ChatBar />}>
      <div className="cu-tour-card cu-tour-map">
        <svg viewBox="0 0 200 84" preserveAspectRatio="xMidYMid slice">
          <path d="M-5 62 70 44 130 58 205 30M48 -5 70 44 62 90M150 -5 130 58 142 90M-5 20 58 16 150 8" />
        </svg>
        <Icon name="pin" size={26} />
        <small>Live location, 15 min left</small>
      </div>
      <PaperClipMenu chosen="Location" />
    </Phone>
  );
}

export function ExpenseScene() {
  return (
    <Phone bar={<ChatBar />}>
      <div className="cu-tour-card">
        <span className="cu-tour-sum">
          <strong>Dinner</strong>
          <strong>₹1,200</strong>
        </span>
        <small>Split equally between 4</small>
        <span className="cu-tour-sum">
          <small>Your share</small>
          <strong>₹300</strong>
        </span>
      </div>
      <PaperClipMenu chosen="Split expense" />
    </Phone>
  );
}
