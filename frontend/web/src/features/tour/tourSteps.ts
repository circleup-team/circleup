import type { ComponentType } from 'react';
import {
  AddFriendScene,
  AnswerRequestScene,
  CurrentLocationScene,
  EventPlaceScene,
  InvitePeopleScene,
  JoinGroupScene,
  LiveLocationScene,
  LocationScene,
  MessageFriendScene,
  NewEventScene,
  NewGroupScene,
  OtherPlaceScene,
  PayShareScene,
  ReachScene,
  ReminderScene,
  RsvpScene,
  SplitAmountsScene,
  SplitEvenlyScene,
  SplitExpenseScene,
  SplitPercentScene,
  SplitSharesScene,
  StopSharingScene,
  WhoIsComingScene,
  type SceneProps,
} from './clips.tsx';

export interface TourClip {
  title: string;
  text: string;
  Scene: ComponentType<SceneProps>;
  /** How long each beat of the clip stays, in milliseconds; after the last one it starts again. */
  beats: readonly number[];
}

export interface TourStep extends TourClip {
  /** What "Read more" shows, one after the other. */
  more: readonly TourClip[];
}

/** A beat in which something is pressed: the pointer has to get there first. */
const PRESS = 1500;
const TYPE = 1500;
const LOOK = 1300;
/** The result at the end. */
const RESULT = 2600;

export const TOUR_STEPS: readonly TourStep[] = [
  {
    title: 'Find your friends',
    text: 'Open Friends in the menu and add people by email or phone number. They become friends once they accept.',
    Scene: AddFriendScene,
    beats: [PRESS, TYPE, PRESS, LOOK, RESULT],
    more: [
      {
        title: 'Answer a request',
        text: 'Requests to you wait under Pending. Accept or decline them there.',
        Scene: AnswerRequestScene,
        beats: [PRESS, LOOK, PRESS, RESULT],
      },
      {
        title: 'Message and call',
        text: 'Open a friend to send a message or start a voice or video call. You do not need a shared group.',
        Scene: MessageFriendScene,
        beats: [PRESS, LOOK, LOOK, PRESS, RESULT],
      },
      {
        title: 'Who can reach you',
        text: 'In Settings, Privacy and Security, choose who can message you and who can call you.',
        Scene: ReachScene,
        beats: [PRESS, PRESS, RESULT],
      },
    ],
  },
  {
    title: 'Join a group',
    text: 'Open an invite link and accept it, or start your own group and invite others.',
    Scene: JoinGroupScene,
    beats: [LOOK, PRESS, LOOK, RESULT],
    more: [
      {
        title: 'Start a group',
        text: 'Choose New group in the menu and give it a name. You can add a photo later.',
        Scene: NewGroupScene,
        beats: [PRESS, TYPE, PRESS, RESULT],
      },
      {
        title: 'Invite people',
        text: 'Copy the link of the group and send it to anyone, or add members yourself.',
        Scene: InvitePeopleScene,
        beats: [PRESS, LOOK, PRESS, RESULT],
      },
    ],
  },
  {
    title: 'Create an event',
    text: 'In a chat, press the paper clip and choose Event. Give it a title and a time.',
    Scene: NewEventScene,
    beats: [PRESS, PRESS, TYPE, PRESS, RESULT],
    more: [
      {
        title: 'Say if you are coming',
        text: "Answer Going, Maybe or Can't go on the card. You can change it until the event starts.",
        Scene: RsvpScene,
        beats: [PRESS, LOOK, PRESS, RESULT],
      },
      {
        title: 'See who is coming',
        text: 'Open the event to see what everyone answered.',
        Scene: WhoIsComingScene,
        beats: [PRESS, 700, 700, 700, RESULT],
      },
      {
        title: 'Add a place',
        text: 'Type an address or find it on the map. Members get directions from the card.',
        Scene: EventPlaceScene,
        beats: [PRESS, TYPE, PRESS, PRESS, RESULT],
      },
      {
        title: 'Set a reminder',
        text: 'The organiser and group admins can add reminders. They go to everyone who answered Going or Maybe.',
        Scene: ReminderScene,
        beats: [PRESS, LOOK, 900, RESULT],
      },
    ],
  },
  {
    title: 'Send your location',
    text: 'Press the paper clip and choose Location. Send where you are now, or share it live.',
    Scene: LocationScene,
    beats: [PRESS, PRESS, PRESS, RESULT],
    more: [
      {
        title: 'Current location',
        text: 'Send My Current Location shows where you are now. It does not move when you do.',
        Scene: CurrentLocationScene,
        beats: [PRESS, PRESS, LOOK, RESULT],
      },
      {
        title: 'Live location',
        text: 'Share My Live Location for 15 minutes, 1 hour or 8 hours. The map follows you for that time.',
        Scene: LiveLocationScene,
        beats: [PRESS, PRESS, PRESS, LOOK, LOOK, LOOK, RESULT],
      },
      {
        title: 'Stop sharing',
        text: 'The bar at the top shows how much time is left. Press the cross to stop at once.',
        Scene: StopSharingScene,
        beats: [LOOK, PRESS, RESULT],
      },
      {
        title: 'Another place',
        text: 'Search for a place, or set a point on the map, and send that instead.',
        Scene: OtherPlaceScene,
        beats: [PRESS, TYPE, PRESS, PRESS, RESULT],
      },
    ],
  },
  {
    title: 'Split an expense',
    text: 'Press the paper clip, choose Split expense and enter the amount. Everyone sees their share.',
    Scene: SplitExpenseScene,
    beats: [PRESS, PRESS, TYPE, 2200, RESULT],
    more: [
      {
        title: 'Split evenly',
        text: 'Everyone pays the same. Untick whoever is not part of it.',
        Scene: SplitEvenlyScene,
        beats: [LOOK, PRESS, RESULT],
      },
      {
        title: 'Split by percentages',
        text: 'Enter a percentage for each person. The last one gets what is left of 100.',
        Scene: SplitPercentScene,
        beats: [PRESS, 900, 900, 900, RESULT],
      },
      {
        title: 'Split by shares',
        text: 'Give more shares to someone who pays for more. Two shares cost twice as much as one.',
        Scene: SplitSharesScene,
        beats: [PRESS, PRESS, PRESS, RESULT],
      },
      {
        title: 'Split by amounts',
        text: 'Enter what each person pays. The last one gets what is left.',
        Scene: SplitAmountsScene,
        beats: [PRESS, 900, 900, 900, RESULT],
      },
      {
        title: 'Pay your share',
        text: 'Press Pay on the card. Everyone sees who has paid and how much is left.',
        Scene: PayShareScene,
        beats: [PRESS, LOOK, LOOK, RESULT],
      },
    ],
  },
];
