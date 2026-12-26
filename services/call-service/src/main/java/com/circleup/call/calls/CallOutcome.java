package com.circleup.call.calls;

/** What a call was to the person whose history it is in. */
public enum CallOutcome {
    /** They started it. */
    OUTGOING,
    /** Someone else started it and they joined. */
    JOINED,
    /** They turned down the ring and never joined. */
    DECLINED,
    /** It ended without them joining or declining. */
    MISSED,
    /** It is still open and they have not joined or declined yet. */
    WAITING
}
