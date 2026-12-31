package com.circleup.group.friends;

import java.util.regex.Pattern;

/** Phone numbers as accounts keep them: E.164, e.g. {@code +919876543210}. */
final class PhoneNumbers {

    private static final String DEFAULT_COUNTRY = "91";
    private static final int INDIAN_LENGTH = 10;
    private static final Pattern E164 = Pattern.compile("\\+[1-9]\\d{6,14}");

    private PhoneNumbers() {
    }

    /** A number without a country code is Indian. */
    static String toE164(String typed) {
        String number = typed.replaceAll("[\\s().-]+", "");
        if (number.startsWith("00")) {
            number = "+" + number.substring(2);
        }
        if (!number.startsWith("+")) {
            String national = number.startsWith("0") ? number.substring(1) : number;
            number = national.length() == INDIAN_LENGTH
                    ? "+" + DEFAULT_COUNTRY + national
                    : "+" + number;
            boolean indian = number.startsWith("+" + DEFAULT_COUNTRY)
                    && number.length() == 1 + DEFAULT_COUNTRY.length() + INDIAN_LENGTH;
            if (!indian) {
                throw new IllegalArgumentException("Enter a 10-digit number, or start with + and the country code");
            }
        }
        if (!E164.matcher(number).matches()) {
            throw new IllegalArgumentException("Enter a valid phone number");
        }
        return number;
    }
}
