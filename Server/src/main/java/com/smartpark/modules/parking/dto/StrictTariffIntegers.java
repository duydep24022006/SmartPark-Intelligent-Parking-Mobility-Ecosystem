package com.smartpark.modules.parking.dto;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.deser.std.StdDeserializer;

import java.io.IOException;

/** Tariff JSON fields accept integer tokens only, independent of global coercion settings. */
public final class StrictTariffIntegers {
    private StrictTariffIntegers() {}

    public static final class Int extends StdDeserializer<Integer> {
        public Int() { super(Integer.class); }

        @Override public Integer deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (!parser.hasToken(JsonToken.VALUE_NUMBER_INT)) {
                return context.reportInputMismatch(Integer.class, "Expected an integer JSON number");
            }
            return parser.getIntValue();
        }
    }

    public static final class Vnd extends StdDeserializer<Long> {
        public Vnd() { super(Long.class); }

        @Override public Long deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (!parser.hasToken(JsonToken.VALUE_NUMBER_INT)) {
                return context.reportInputMismatch(Long.class, "Expected an integer JSON number");
            }
            return parser.getLongValue();
        }
    }
}
