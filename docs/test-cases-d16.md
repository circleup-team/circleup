# D-16 call and event test cases

Each ID is a JUnit tag. These unit tests use mocked dependencies. For live audio and video checks see [the two-device procedure](D14-laptop-phone-call-test.md).

| Case | Expected behavior | Test class |
|---|---|---|
| `TC-CALL-01` | Resolve overrides by scope and fall back to defaults | `CallRuleServiceTest` |
| `TC-CALL-02` | Start and ring members only when authorized and enabled | `CallServiceTest` |
| `TC-CALL-03` | Reject duplicate starts and clean up failed room creation | `CallServiceTest` |
| `TC-CALL-04` | Scope join tokens to the room and enforce video and capacity limits | `CallLifecycleServiceTest` |
| `TC-CALL-05` | End on the final decline and suppress duplicate notifications | `CallLifecycleServiceTest` |
| `TC-CALL-06` | Disconnect departing users and end empty calls | `CallLifecycleServiceTest` |
| `TC-CALL-07` | Authorize explicit termination and tolerate retries | `CallLifecycleServiceTest` |
| `TC-CALL-08` | Expire unanswered and active calls at their respective deadlines | `CallAutoEndServiceTest` |
| `TC-EVT-01` | Resolve scoped rules and preserve zero reminders | `EventRuleServiceTest` |
| `TC-EVT-02` | Enforce membership and valid times on creation | `EventServiceTest` |
| `TC-EVT-03` | Restrict edits and cancellation and clear pending reminders | `EventServiceTest` |
| `TC-EVT-04` | Accept member RSVPs and return counts with the viewer's answer | `EventServiceTest` |
| `TC-EVT-05` | Deliver due reminders to eligible members, retry failures and discard stale reminders | `ReminderDispatcherTest` |
| `TC-EVT-06` | Allow authorized calls and notifications until the event ends | `EventCallServiceTest` |

Run from the repository root with JDK 21 and Maven. To select one case, replace the expression after `-Dgroups=` with its ID.

```
mvn -pl services/call-service,services/events-service -am test "-Dgroups=TC-CALL-01 | TC-CALL-02 | TC-CALL-03 | TC-CALL-04 | TC-CALL-05 | TC-CALL-06 | TC-CALL-07 | TC-CALL-08 | TC-EVT-01 | TC-EVT-02 | TC-EVT-03 | TC-EVT-04 | TC-EVT-05 | TC-EVT-06"
```
