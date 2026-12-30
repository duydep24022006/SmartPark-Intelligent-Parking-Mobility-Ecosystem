package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.MemoryCacheImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Bounded JPEG decoding and canonical re-encoding; removes EXIF/GPS and other source metadata. */
public final class GateEvidenceImage {
    public static final int MAX_BYTES = 512 * 1024;
    private static final int MAX_DIMENSION = 1600;
    private static final int MAX_PIXELS = 1_920_000;
    private GateEvidenceImage() {}

    public static byte[] canonicalize(byte[] bytes) {
        if (bytes.length < 4 || bytes.length > MAX_BYTES
                || (bytes[0] & 255) != 255 || (bytes[1] & 255) != 216
                || (bytes[bytes.length - 2] & 255) != 255 || (bytes[bytes.length - 1] & 255) != 217) {
            throw invalid();
        }
        try (var in = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReadersByFormatName("JPEG");
            if (!readers.hasNext()) throw invalid();
            ImageReader reader = readers.next();
            try {
                reader.setInput(in, true, true);
                int w = reader.getWidth(0), h = reader.getHeight(0);
                if (w < 1 || h < 1 || w > MAX_DIMENSION || h > MAX_DIMENSION || (long) w * h > MAX_PIXELS) {
                    throw invalid();
                }
                boolean[] warned = {false};
                reader.addIIOReadWarningListener((r, warning) -> warned[0] = true);
                BufferedImage decoded = reader.read(0);
                if (decoded == null || warned[0] || decoded.getWidth() != w || decoded.getHeight() != h) throw invalid();
                BufferedImage rgb = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
                var graphics = rgb.createGraphics();
                try { graphics.drawImage(decoded, 0, 0, null); } finally { graphics.dispose(); decoded.flush(); }
                var out = new ByteArrayOutputStream();
                try (var stream = new MemoryCacheImageOutputStream(out)) {
                    if (!ImageIO.write(rgb, "JPEG", stream)) throw invalid();
                    stream.flush();
                } finally { rgb.flush(); }
                byte[] result = out.toByteArray();
                if (result.length > MAX_BYTES) throw invalid();
                return result;
            } finally { reader.dispose(); }
        } catch (IOException | RuntimeException e) {
            if (e instanceof ApiException api) throw api;
            throw invalid();
        }
    }

    public static String sha256(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException("SHA-256 unavailable"); }
    }

    private static ApiException invalid() {
        return new ApiException(ErrorCode.VALIDATION_ERROR, "Ảnh JPEG không hợp lệ hoặc vượt giới hạn");
    }
}
