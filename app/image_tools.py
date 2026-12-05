import os
import logging
from collections import deque
from typing import List, Tuple, Optional, Dict, Any
from PIL import Image, ImageOps, ImageFilter, ImageChops, UnidentifiedImageError

logger = logging.getLogger(__name__)

# Standard Windows icon sizes (from small menu icon to 256x256 high-res)
STANDARD_ICO_SIZES = [
    (16, 16),    # Tray, Menús de programas, lista pequeña
    (24, 24),    # Menús medianos, barras de herramientas
    (32, 32),    # Explorador de archivos (normal), acceso directo en escritorio
    (48, 48),    # Iconos grandes en Windows
    (64, 64),    # Vista ampliada
    (128, 128),  # Vista muy grande
    (256, 256),  # Icono ultra HD Windows 10/11
]

def make_square_with_contain(img: Image.Image, fill_color=(0, 0, 0, 0)) -> Image.Image:
    """
    Renders image contained inside a square aspect ratio preserving proportions,
    ideal for Windows icons so they don't get stretched or distorted.
    """
    w, h = img.size
    if w == h:
        return img
    
    max_dim = max(w, h)
    square_img = Image.new("RGBA", (max_dim, max_dim), fill_color)
    offset_x = (max_dim - w) // 2
    offset_y = (max_dim - h) // 2
    # Copiar los canales originales: usar alpha como máscara lo aplicaría dos veces.
    square_img.paste(img, (offset_x, offset_y))
    return square_img

def convert_to_ico(
    input_path: str,
    output_path: str,
    selected_sizes: Optional[List[int]] = None,
    keep_aspect_ratio: bool = True
) -> Dict[str, Any]:
    """
    Converts any image (PNG, JPG, WebP, BMP, etc.) to a multi-resolution Windows .ICO file.
    """
    allowed = {size[0] for size in STANDARD_ICO_SIZES}
    requested = [size[0] for size in STANDARD_ICO_SIZES] if selected_sizes is None else selected_sizes
    if not requested or any(type(size) is not int or size not in allowed for size in requested):
        raise ValueError("Tamaños ICO inválidos. Usa 16, 24, 32, 48, 64, 128 o 256 px.")
    sizes = [(size, size) for size in sorted(set(requested))]
    largest = sizes[-1][0]

    try:
        with Image.open(input_path) as src:
            original_size = src.size[::-1] if src.getexif().get(274) in (5, 6, 7, 8) else src.size
            # JPEG puede decodificarse a menor resolución antes de crear el lienzo RGBA.
            src.draft("RGB", (largest, largest))
            oriented = ImageOps.exif_transpose(src)
            if oriented.mode == "P":
                oriented = oriented.convert("RGBA")
            if keep_aspect_ratio:
                scale = largest / max(oriented.size)
                target_size = (max(1, round(oriented.width * scale)), max(1, round(oriented.height * scale)))
                img = oriented.resize(target_size, Image.Resampling.LANCZOS).convert("RGBA")
                # Lienzo de tamaño final incluso para imágenes menores de 16 px.
                canvas = Image.new("RGBA", (largest, largest), (0, 0, 0, 0))
                canvas.paste(img, ((largest - img.width) // 2, (largest - img.height) // 2))
                img = canvas
            else:
                img = oriented.resize((largest, largest), Image.Resampling.LANCZOS).convert("RGBA")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ValueError("La imagen está dañada, es demasiado grande o su formato no es compatible.") from exc

    img.save(output_path, format="ICO", sizes=sizes)
    with Image.open(output_path) as icon:
        actual_sizes = sorted(width for width, height in icon.ico.sizes() if width == height)
    if actual_sizes != [size[0] for size in sizes]:
        raise RuntimeError("No se pudieron generar todos los tamaños del icono.")
        
    file_size = os.path.getsize(output_path)
    return {
        "success": True,
        "output_path": output_path,
        "filename": os.path.basename(output_path),
        "file_size": file_size,
        "original_size": original_size,
        "sizes_included": actual_sizes
    }

def convert_image_format(
    input_path: str,
    output_path: str,
    target_format: str,
    quality: int = 95,
    bg_color_for_opaque: Tuple[int, int, int] = (255, 255, 255)
) -> Dict[str, Any]:
    """
    Converts image between formats (JPG, PNG, WEBP, BMP, etc.).
    """
    target_format_clean = target_format.strip().lower()
    if target_format_clean in ["jpg", "jpeg"]:
        save_format = "JPEG"
    elif target_format_clean == "png":
        save_format = "PNG"
    elif target_format_clean == "webp":
        save_format = "WEBP"
    elif target_format_clean == "bmp":
        save_format = "BMP"
    elif target_format_clean == "ico":
        save_format = "ICO"
    else:
        raise ValueError("Formato de imagen no compatible.")

    with Image.open(input_path) as src:
        src = ImageOps.exif_transpose(src)
        original_size = src.size

        if save_format in ["JPEG", "BMP"]:
            # Opaque formats require RGB mode; handle transparent background gracefully
            if src.mode in ("RGBA", "LA") or (src.mode == "P" and "transparency" in src.info):
                rgba = src.convert("RGBA")
                bg = Image.new("RGB", rgba.size, bg_color_for_opaque)
                bg.paste(rgba, (0, 0), mask=rgba.split()[3])
                out_img = bg
            else:
                out_img = src.convert("RGB")
            
            if save_format == "JPEG":
                out_img.save(output_path, format=save_format, quality=quality, optimize=True)
            else:
                out_img.save(output_path, format=save_format)
        elif save_format == "ICO":
            result = convert_to_ico(input_path, output_path)
            return {**result, "format": "ICO", "dimensions": result["original_size"]}
        elif save_format == "WEBP":
            out_img = src.convert("RGBA") if src.mode in ("RGBA", "LA") or "transparency" in src.info else src.convert("RGB")
            out_img.save(output_path, format="WEBP", quality=quality, method=6)
        else:  # PNG or default
            out_img = src.convert("RGBA") if src.mode in ("RGBA", "LA") or "transparency" in src.info else src.convert("RGB")
            out_img.save(output_path, format="PNG", optimize=True)

        file_size = os.path.getsize(output_path)
        return {
            "success": True,
            "output_path": output_path,
            "filename": os.path.basename(output_path),
            "file_size": file_size,
            "dimensions": original_size,
            "format": save_format
        }

def remove_background_ai(
    input_path: str,
    output_path: str,
    iterations: int = 5,
    margin_ratio: float = 0.04,
    feather: int = 1
) -> Dict[str, Any]:
    """
    Intelligently extracts people, characters, and foreground subjects from complex backgrounds
    (stars, space, rooms, landscapes) using OpenCV GrabCut energy minimization segmentation.
    """
    try:
        import cv2
        import numpy as np
    except ImportError as exc:
        logger.warning("GrabCut no está disponible; se usará eliminación por color: %s", exc)
        result = remove_background_color(input_path, output_path, tolerance=25, feather=feather)
        result["mode"] = "color_threshold_fallback"
        return result

    try:
        # Pillow aplica EXIF y normaliza CMYK, paleta y PNG de 16 bits antes de GrabCut.
        with Image.open(input_path) as source:
            rgba = np.array(ImageOps.exif_transpose(source).convert("RGBA"))
        original_alpha = rgba[:, :, 3]
        img = cv2.cvtColor(rgba[:, :, :3], cv2.COLOR_RGB2BGR)

        h, w = img.shape[:2]
        if min(h, w) < 8:
            raise ValueError("La imagen es demasiado pequeña para la segmentación GrabCut.")

        # Downscale for fast GrabCut if image is huge (e.g. 4K or 2560px)
        max_dim = 1000
        scale = 1.0
        if max(h, w) > max_dim:
            scale = max_dim / float(max(h, w))
            new_w = max(1, int(w * scale))
            new_h = max(1, int(h * scale))
            img_work = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)
        else:
            img_work = img.copy()

        sh, sw = img_work.shape[:2]
        if min(sh, sw) < 8:
            raise ValueError("La proporción de la imagen no permite la segmentación GrabCut.")
        bgd_model = np.zeros((1, 65), np.float64)
        fgd_model = np.zeros((1, 65), np.float64)

        # Border margin
        if not 0 <= margin_ratio < 0.5:
            raise ValueError("El margen de segmentación debe estar entre 0 y 0.5.")
        border_x = min(max(1, int(sw * margin_ratio)), (sw - 2) // 2)
        border_y = min(max(1, int(sh * margin_ratio)), (sh - 2) // 2)

        # Compute Frequency-Tuned Saliency to distinguish salient subject (person/character) from background
        lab = cv2.cvtColor(img_work, cv2.COLOR_BGR2LAB)
        blurred = cv2.GaussianBlur(lab, (11, 11), 0)
        mean_lab = np.mean(lab, axis=(0, 1))
        diff = blurred.astype(np.float32) - mean_lab
        sal = np.sqrt(np.sum(diff ** 2, axis=2))
        sal_norm = cv2.normalize(sal, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)

        # Center Gaussian prior (salient subjects are centered in composition)
        y_grid, x_grid = np.ogrid[:sh, :sw]
        cy, cx = sh / 2.0, sw / 2.0
        sigma_y, sigma_x = max(1.0, sh / 2.5), max(1.0, sw / 2.5)
        center_prior = np.exp(-((x_grid - cx) ** 2 / (2 * sigma_x ** 2) + (y_grid - cy) ** 2 / (2 * sigma_y ** 2)))

        weighted_sal = (sal_norm.astype(np.float32) / 255.0) * center_prior
        weighted_sal_norm = cv2.normalize(weighted_sal, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)

        # Initialize GrabCut mask
        mask = np.full((sh, sw), cv2.GC_PR_BGD, dtype=np.uint8)

        # Definite background at outer borders
        mask[:border_y, :] = cv2.GC_BGD
        mask[-border_y:, :] = cv2.GC_BGD
        mask[:, :border_x] = cv2.GC_BGD
        mask[:, -border_x:] = cv2.GC_BGD

        # Segment center regions by saliency percentiles
        inner_mask = np.zeros((sh, sw), dtype=bool)
        inner_mask[border_y:-border_y, border_x:-border_x] = True

        med_thresh = np.percentile(weighted_sal_norm[inner_mask], 50)
        high_thresh = np.percentile(weighted_sal_norm[inner_mask], 80)

        mask[inner_mask & (weighted_sal_norm >= med_thresh)] = cv2.GC_PR_FGD
        mask[inner_mask & (weighted_sal_norm >= high_thresh)] = cv2.GC_FGD

        # Check for face/person detection using OpenCV cascades to boost person recognition
        try:
            face_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
            gray = cv2.cvtColor(img_work, cv2.COLOR_BGR2GRAY)
            faces = face_cascade.detectMultiScale(gray, 1.1, 4)
            for (fx, fy, fw, fh) in faces:
                mask[max(0, fy):min(sh, fy + fh), max(0, fx):min(sw, fx + fw)] = cv2.GC_FGD
        except Exception:
            pass

        # If no definite foreground was detected, initialize rectangular center prior
        if np.sum(mask == cv2.GC_FGD) == 0:
            cx_min, cx_max = max(border_x, int(sw * 0.15)), min(sw - border_x, int(sw * 0.85))
            cy_min, cy_max = max(border_y, int(sh * 0.10)), min(sh - border_y, int(sh * 0.90))
            mask[cy_min:cy_max, cx_min:cx_max] = cv2.GC_PR_FGD

        cv2.grabCut(img_work, mask, None, bgd_model, fgd_model, iterations, cv2.GC_INIT_WITH_MASK)

        # Foreground corresponds to GC_FGD (1) or GC_PR_FGD (3)
        fg_mask_work = np.where((mask == 1) | (mask == 3), 255, 0).astype('uint8')

        # Morphological cleanup: remove small noise specs and smooth boundaries
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
        fg_mask_work = cv2.morphologyEx(fg_mask_work, cv2.MORPH_CLOSE, kernel)

        # Scale mask back to original resolution if downscaled
        if scale != 1.0:
            fg_mask = cv2.resize(fg_mask_work, (w, h), interpolation=cv2.INTER_LINEAR)
        else:
            fg_mask = fg_mask_work

        # Feather edges for smooth anti-aliasing
        if feather > 0:
            fg_mask = cv2.GaussianBlur(fg_mask, (0, 0), float(feather))
        if original_alpha is not None:
            fg_mask = cv2.multiply(fg_mask, original_alpha, scale=1.0 / 255)

        # Merge original BGR with high-fidelity alpha mask
        b, g, r = cv2.split(img)
        rgba = cv2.merge([b, g, r, fg_mask])

        is_success, buffer = cv2.imencode(".png", rgba)
        if not is_success:
            raise ValueError("Error al codificar imagen PNG transparente.")

        with open(output_path, "wb") as f:
            f.write(buffer)

        file_size = os.path.getsize(output_path)
        return {
            "success": True,
            "output_path": output_path,
            "filename": os.path.basename(output_path),
            "file_size": file_size,
            "dimensions": (w, h),
            "mode": "ai_person_segmentation"
        }
    except (ValueError, cv2.error) as exc:
        logger.warning("No se pudo segmentar con GrabCut; se usará eliminación por color: %s", exc)
        result = remove_background_color(input_path, output_path, tolerance=25, feather=feather)
        result["mode"] = "color_threshold_fallback"
        return result


def remove_background_color(
    input_path: str,
    output_path: str,
    tolerance: int = 25,
    feather: int = 1,
    contiguous: bool = True,
    sample_corner_points: bool = True,
    target_bg_color: Optional[Tuple[int, int, int]] = None,
    invert_selection: bool = False
) -> Dict[str, Any]:
    """
    Removes solid color backgrounds (white, green screen, solid colors, logos).
    """
    with Image.open(input_path) as src:
        rgba = ImageOps.exif_transpose(src).convert("RGBA")
        w, h = rgba.size
        pixels = rgba.load()

        if target_bg_color is None and sample_corner_points:
            corners = [
                pixels[0, 0][:3],
                pixels[w - 1, 0][:3],
                pixels[0, h - 1][:3],
                pixels[w - 1, h - 1][:3],
            ]
            avg_r = sum(c[0] for c in corners) // len(corners)
            avg_g = sum(c[1] for c in corners) // len(corners)
            avg_b = sum(c[2] for c in corners) // len(corners)
            target_rgb = (avg_r, avg_g, avg_b)
        elif target_bg_color is not None:
            target_rgb = target_bg_color[:3]
        else:
            target_rgb = (255, 255, 255)

        tr, tg, tb = target_rgb
        dist_threshold = (tolerance / 100.0) * 255.0

        def color_matches(r, g, b) -> bool:
            dist_squared = (r - tr) ** 2 + (g - tg) ** 2 + (b - tb) ** 2
            return dist_squared <= dist_threshold ** 2

        mask = Image.new("L", (w, h), 255 if not invert_selection else 0)
        mask_pixels = mask.load()

        if contiguous:
            visited = bytearray(w * h)
            queue = deque()

            for x in range(w):
                p = pixels[x, 0]
                if color_matches(p[0], p[1], p[2]):
                    queue.append((x, 0))
                    visited[0 * w + x] = 1
                p = pixels[x, h - 1]
                if color_matches(p[0], p[1], p[2]):
                    queue.append((x, h - 1))
                    visited[(h - 1) * w + x] = 1

            for y in range(h):
                p = pixels[0, y]
                if color_matches(p[0], p[1], p[2]) and not visited[y * w + 0]:
                    queue.append((0, y))
                    visited[y * w + 0] = 1
                p = pixels[w - 1, y]
                if color_matches(p[0], p[1], p[2]) and not visited[y * w + (w - 1)]:
                    queue.append((w - 1, y))
                    visited[y * w + (w - 1)] = 1

            while queue:
                cx, cy = queue.popleft()
                mask_pixels[cx, cy] = 0 if not invert_selection else 255

                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < w and 0 <= ny < h:
                        idx = ny * w + nx
                        if not visited[idx]:
                            visited[idx] = 1
                            np_pix = pixels[nx, ny]
                            if color_matches(np_pix[0], np_pix[1], np_pix[2]):
                                queue.append((nx, ny))
        else:
            try:
                import numpy as np
                arr = np.array(rgba)
                diff = (arr[:, :, 0].astype(np.int32) - tr) ** 2 + \
                       (arr[:, :, 1].astype(np.int32) - tg) ** 2 + \
                       (arr[:, :, 2].astype(np.int32) - tb) ** 2
                match_mask = diff <= dist_threshold ** 2
                mask_arr = np.full((h, w), 255 if not invert_selection else 0, dtype=np.uint8)
                mask_arr[match_mask] = 0 if not invert_selection else 255
                mask = Image.fromarray(mask_arr, mode="L")
            except Exception:
                for y in range(h):
                    for x in range(w):
                        p = pixels[x, y]
                        if color_matches(p[0], p[1], p[2]):
                            mask_pixels[x, y] = 0 if not invert_selection else 255

        if feather > 0:
            mask = mask.filter(ImageFilter.GaussianBlur(radius=feather))

        r, g, b, original_alpha = rgba.split()
        result_img = Image.merge("RGBA", (r, g, b, ImageChops.multiply(mask, original_alpha)))
        result_img.save(output_path, format="PNG", optimize=True)

        file_size = os.path.getsize(output_path)
        return {
            "success": True,
            "output_path": output_path,
            "filename": os.path.basename(output_path),
            "file_size": file_size,
            "dimensions": (w, h),
            "detected_bg": target_rgb,
            "mode": "color_threshold"
        }


def remove_background(
    input_path: str,
    output_path: str,
    method: str = "ai",
    tolerance: int = 25,
    feather: int = 1,
    contiguous: bool = True,
    sample_corner_points: bool = True,
    target_bg_color: Optional[Tuple[int, int, int]] = None,
    invert_selection: bool = False,
    iterations: int = 5
) -> Dict[str, Any]:
    """
    Main background remover entry point. Dispatches to AI person/subject segmentation
    or solid color removal depending on selected method.
    """
    if method == "ai":
        return remove_background_ai(input_path, output_path, iterations=iterations, feather=feather)
    else:
        return remove_background_color(
            input_path=input_path,
            output_path=output_path,
            tolerance=tolerance,
            feather=feather,
            contiguous=contiguous,
            sample_corner_points=sample_corner_points,
            target_bg_color=target_bg_color,
            invert_selection=invert_selection
        )

