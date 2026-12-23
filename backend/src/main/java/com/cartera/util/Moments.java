package com.cartera.util;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;

/** Si una hora o una fecha con la forma correcta existe de verdad (ni las 99:99 ni el 40 del mes 13). */
public final class Moments {

    private Moments() {
    }

    /** {@code HH:MM}. */
    public static boolean isTime(String t) {
        try {
            LocalTime.parse(t);
            return true;
        } catch (DateTimeParseException e) {
            return false;
        }
    }

    /** {@code AAAA-MM-DD} o {@code AAAA-MM-DDTHH:MMZ}, leídas como al medir un aviso de línea (AlertRules). */
    public static boolean exists(String t) {
        try {
            if (t.length() == 10) LocalDate.parse(t);
            else Instant.parse(t.replace("Z", ":00Z"));
            return true;
        } catch (DateTimeParseException e) {
            return false;
        }
    }
}
