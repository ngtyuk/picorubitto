'use strict';

window.createGameRenderer3D = function ({ context, rgb565ToRgb, retainAsset, assetHandle }) {

  const DISPLAY_WIDTH = 320;
  const DISPLAY_HEIGHT = 240;
  const THREE_D_FIXED_ONE = 65536;
  const THREE_D_FIXED_HALF = THREE_D_FIXED_ONE / 2;
  const THREE_D_FIXED_COORD_LIMIT = 4096;
  const THREE_D_FIXED_VALUE_LIMIT = 32768;
  const THREE_D_INDEXED_MAX_VERTICES = 256;
  // Internal comparison switches, fixed when this renderer instance is loaded.
  const threeDLineClip = window.GAME_3D_LINE_CLIP !== false;
  const threeDTriangleMode = [0, 1, 2, 3].includes(window.GAME_3D_TRIANGLE_MODE)
    ? window.GAME_3D_TRIANGLE_MODE : 2;
  const threeDModelShared = window.GAME_3D_MODEL_SHARED !== false;
  const threeDProjectionCache = window.GAME_3D_PROJECTION_CACHE !== false;
  let threeDWidth = DISPLAY_WIDTH;
  let threeDHeight = DISPLAY_HEIGHT;
  let threeDScale2x = false;
  let threeDViewport = {
    x: 0,
    y: 0,
    width: DISPLAY_WIDTH,
    height: DISPLAY_HEIGHT
  };
  let threeDDepthBuffer = null;
  let threeDImage = null;
  let threeDImageDirty = false;
  let threeDFrameActive = false;
  let threeDCamera = {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    fovDegrees: 70,
    nearClip: 0.1,
    farClip: 100,
    focalLength: 228.5,
    sinYaw: 0,
    cosYaw: 1,
    sinPitch: 0,
    cosPitch: 1,
    depthScaleFixed: 6560,
    depthBiasFixed: -66,
    xFixed: 0,
    yFixed: 0,
    zFixed: 0,
    focalLengthFixed: Math.round(228.5 * THREE_D_FIXED_ONE),
    sinYawFixed: 0,
    cosYawFixed: THREE_D_FIXED_ONE,
    sinPitchFixed: 0,
    cosPitchFixed: THREE_D_FIXED_ONE
  };

  function updateThreeDScaleMode() {
    threeDScale2x = threeDWidth * 2 === threeDViewport.width &&
      threeDHeight * 2 === threeDViewport.height;
  }

  function threeDBeginFrame() {
    flushThreeDImage();
    const depthSize = threeDWidth * threeDHeight;
    if (!threeDDepthBuffer || threeDDepthBuffer.length !== depthSize) {
      threeDDepthBuffer = new Uint16Array(depthSize);
    } else {
      threeDDepthBuffer.fill(0);
    }
    threeDImage = null;
    threeDFrameActive = true;
  }

  function set3DViewport(x, y, width, height) {
    if (threeDFrameActive || !Number.isInteger(x) || !Number.isInteger(y) ||
        !Number.isInteger(width) || !Number.isInteger(height) || x < 0 ||
        y < 0 || width <= 0 || height <= 0 || x + width > DISPLAY_WIDTH ||
        y + height > DISPLAY_HEIGHT) {
      return false;
    }
    threeDViewport = {x: x, y: y, width: width, height: height};
    updateThreeDScaleMode();
    return true;
  }

  function set3DResolution(width, height) {
    if (threeDFrameActive || !Number.isInteger(width) ||
        !Number.isInteger(height) || width <= 0 || height <= 0 ||
        width > DISPLAY_WIDTH || height > DISPLAY_HEIGHT) {
      return false;
    }
    threeDWidth = width;
    threeDHeight = height;
    const halfFov = threeDCamera.fovDegrees * Math.PI / 360;
    const tangent = Math.tan(halfFov);
    threeDCamera.focalLength = threeDWidth * 0.5 / tangent;
    threeDCamera.focalLengthFixed = Math.round(
      threeDCamera.focalLength * THREE_D_FIXED_ONE
    );
    updateThreeDScaleMode();
    threeDDepthBuffer = null;
    threeDImage = null;
    return true;
  }

  function set3DCamera(x, y, z, yaw, pitch, fovDegrees, nearClip, farClip) {
    const values = [x, y, z, yaw, pitch, fovDegrees, nearClip, farClip]
      .map((value) => Number(value));
    if (values.some((value) => !Number.isFinite(value)) ||
        fovDegrees <= 1 || fovDegrees >= 179 || nearClip <= 0 ||
        farClip <= nearClip) {
      throw new Error('invalid 3D camera parameters');
    }
    const halfFov = fovDegrees * Math.PI / 360;
    const tangent = Math.tan(halfFov);
    const focalLength = threeDWidth * 0.5 / tangent;
    const nearInverse = 1 / nearClip;
    const farInverse = 1 / farClip;
    const inverseRange = 1 / (nearInverse - farInverse);
    if (!Number.isFinite(tangent) || tangent <= 0 || !Number.isFinite(focalLength)) {
      throw new Error('invalid 3D camera parameters');
    }
    threeDCamera = {
      x: values[0],
      y: values[1],
      z: values[2],
      yaw: values[3],
      pitch: values[4],
      fovDegrees: values[5],
      nearClip: values[6],
      farClip: values[7],
      focalLength: focalLength,
      sinYaw: Math.sin(values[3]),
      cosYaw: Math.cos(values[3]),
      sinPitch: Math.sin(values[4]),
      cosPitch: Math.cos(values[4]),
      depthScaleFixed: Math.round(inverseRange * THREE_D_FIXED_ONE),
      depthBiasFixed: Math.round(-farInverse * inverseRange * THREE_D_FIXED_ONE),
      xFixed: Math.round(values[0] * THREE_D_FIXED_ONE),
      yFixed: Math.round(values[1] * THREE_D_FIXED_ONE),
      zFixed: Math.round(values[2] * THREE_D_FIXED_ONE),
      focalLengthFixed: Math.round(focalLength * THREE_D_FIXED_ONE),
      sinYawFixed: Math.round(Math.sin(values[3]) * THREE_D_FIXED_ONE),
      cosYawFixed: Math.round(Math.cos(values[3]) * THREE_D_FIXED_ONE),
      sinPitchFixed: Math.round(Math.sin(values[4]) * THREE_D_FIXED_ONE),
      cosPitchFixed: Math.round(Math.cos(values[4]) * THREE_D_FIXED_ONE)
    };
  }

  function threeDTransformVertex(x, y, z) {
    const relativeX = x - threeDCamera.x;
    const relativeY = y - threeDCamera.y;
    const relativeZ = z - threeDCamera.z;
    return {
      x: relativeX * threeDCamera.cosYaw - relativeZ * threeDCamera.sinYaw,
      y: -relativeX * threeDCamera.sinYaw * threeDCamera.sinPitch +
        relativeY * threeDCamera.cosPitch -
        relativeZ * threeDCamera.cosYaw * threeDCamera.sinPitch,
      z: relativeX * threeDCamera.cosPitch * threeDCamera.sinYaw +
        relativeY * threeDCamera.sinPitch +
        relativeZ * threeDCamera.cosPitch * threeDCamera.cosYaw
    };
  }

  function threeDFixedFromFloat(value) {
    return Math.round(value * THREE_D_FIXED_ONE);
  }

  function threeDFixedValueSupported(value) {
    return Number.isFinite(value) && Math.abs(value) <= THREE_D_FIXED_VALUE_LIMIT;
  }

  function threeDFixedMultiply(left, right) {
    const product = left * right;
    return product >= 0
      ? Math.floor(product / THREE_D_FIXED_ONE + 0.5)
      : -Math.floor(-product / THREE_D_FIXED_ONE + 0.5);
  }

  function threeDTransformVertexFixed(x, y, z) {
    const relativeX = threeDFixedFromFloat(x) - threeDCamera.xFixed;
    const relativeY = threeDFixedFromFloat(y) - threeDCamera.yFixed;
    const relativeZ = threeDFixedFromFloat(z) - threeDCamera.zFixed;
    return {
      x: threeDFixedMultiply(relativeX, threeDCamera.cosYawFixed) -
        threeDFixedMultiply(relativeZ, threeDCamera.sinYawFixed),
      y: -threeDFixedMultiply(
        threeDFixedMultiply(relativeX, threeDCamera.sinYawFixed),
        threeDCamera.sinPitchFixed
      ) + threeDFixedMultiply(relativeY, threeDCamera.cosPitchFixed) -
        threeDFixedMultiply(
          threeDFixedMultiply(relativeZ, threeDCamera.cosYawFixed),
          threeDCamera.sinPitchFixed
        ),
      z: threeDFixedMultiply(
        threeDFixedMultiply(relativeX, threeDCamera.sinYawFixed),
        threeDCamera.cosPitchFixed
      ) + threeDFixedMultiply(relativeY, threeDCamera.sinPitchFixed) +
        threeDFixedMultiply(
          threeDFixedMultiply(relativeZ, threeDCamera.cosYawFixed),
          threeDCamera.cosPitchFixed
        )
    };
  }

  function threeDVertexFromFixed(vertex) {
    return {
      x: vertex.x / THREE_D_FIXED_ONE,
      y: vertex.y / THREE_D_FIXED_ONE,
      z: vertex.z / THREE_D_FIXED_ONE
    };
  }

  function threeDClipZ(input, plane, keepGreater) {
    const output = [];
    for (let index = 0; index < input.length; index += 1) {
      const current = input[index];
      const next = input[(index + 1) % input.length];
      const currentInside = keepGreater ? current.z >= plane : current.z <= plane;
      const nextInside = keepGreater ? next.z >= plane : next.z <= plane;
      if (currentInside !== nextInside) {
        const denominator = next.z - current.z;
        const amount = denominator === 0 ? 0 : (plane - current.z) / denominator;
        output.push({
          x: current.x + (next.x - current.x) * amount,
          y: current.y + (next.y - current.y) * amount,
          z: plane
        });
      }
      if (nextInside) output.push(next);
    }
    return output;
  }

  function threeDProjectedAreaNumerator(first, second, third) {
    const deltaX12 = second.x * first.z - first.x * second.z;
    const deltaY12 = second.y * first.z - first.y * second.z;
    const deltaX13 = third.x * first.z - first.x * third.z;
    const deltaY13 = third.y * first.z - first.y * third.z;
    // Positive values match the rasterizer's front-facing screen winding.
    return deltaY13 * deltaX12 - deltaX13 * deltaY12;
  }

  function threeDProjectVertex(vertex) {
    const projected = {
      x: threeDWidth * 0.5 + vertex.x * threeDCamera.focalLength / vertex.z,
      y: threeDHeight * 0.5 - vertex.y * threeDCamera.focalLength / vertex.z,
      inverseZ: 1 / vertex.z
    };
    projected.xFixed = threeDFixedCoordinate(projected.x);
    projected.yFixed = threeDFixedCoordinate(projected.y);
    projected.inverseZFixed = threeDFixedInverseZ(projected.inverseZ);
    return projected;
  }

  function threeDEdge(ax, ay, bx, by, px, py) {
    return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
  }

  function threeDDepthValue(inverseZ) {
    const normalized = inverseZ * threeDCamera.depthScaleFixed /
      THREE_D_FIXED_ONE + threeDCamera.depthBiasFixed;
    if (normalized <= 0) return 0;
    if (normalized >= THREE_D_FIXED_ONE) return 0xffff;
    return Math.floor(normalized * 0xffff / THREE_D_FIXED_ONE + 0.5);
  }

  function ensureThreeDImage() {
    if (!threeDImage) {
      threeDImage = context.getImageData(0, 0, DISPLAY_WIDTH, DISPLAY_HEIGHT);
    }
    return threeDImage;
  }

  // A 3D run stays in ImageData until a Canvas consumer needs the result.
  function flushThreeDImage() {
    if (!threeDImageDirty) return;
    context.putImageData(threeDImage, 0, 0);
    threeDImageDirty = false;
  }

  function beforeCanvasDraw() {
    flushThreeDImage();
    // The next 3D run must include the intervening 2D drawing.
    threeDImage = null;
  }

  function discardThreeDImage() {
    // Full-screen replacements supersede pending pixels without uploading them.
    threeDImage = null;
    threeDImageDirty = false;
  }

  function threeDFixedCoordinate(value) {
    const limit = THREE_D_FIXED_COORD_LIMIT * THREE_D_FIXED_ONE;
    if (value >= THREE_D_FIXED_COORD_LIMIT) return limit;
    if (value <= -THREE_D_FIXED_COORD_LIMIT) return -limit;
    return Math.round(value * THREE_D_FIXED_ONE);
  }

  function threeDFixedInverseZ(inverseZ) {
    return Math.round(inverseZ * THREE_D_FIXED_ONE);
  }

  function threeDProjectFixedVertex(vertex) {
    const projectedX = Math.round(
      vertex.x * threeDCamera.focalLengthFixed / vertex.z
    );
    const projectedY = Math.round(
      vertex.y * threeDCamera.focalLengthFixed / vertex.z
    );
    const inverseZ = Math.round(
      THREE_D_FIXED_ONE * THREE_D_FIXED_ONE / vertex.z
    );
    const projected = {
      xFixed: Math.floor(threeDWidth * THREE_D_FIXED_ONE / 2) + projectedX,
      yFixed: Math.floor(threeDHeight * THREE_D_FIXED_ONE / 2) - projectedY,
      inverseZFixed: inverseZ
    };
    projected.x = projected.xFixed / THREE_D_FIXED_ONE;
    projected.y = projected.yFixed / THREE_D_FIXED_ONE;
    projected.inverseZ = projected.inverseZFixed / THREE_D_FIXED_ONE;
    return projected;
  }

  function threeDProjectSharedVertex(vertex) {
    if (!threeDProjectionCache) return threeDProjectFixedVertex(vertex);
    // Camera-space vertex objects belong to one draw; they are never reused
    // across different input arrays, cameras, frames, or Model instances.
    if (vertex.projected === undefined) vertex.projected = threeDProjectFixedVertex(vertex);
    return vertex.projected;
  }

  function threeDFixedEdge(ax, ay, bx, by, px, py) {
    return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
  }

  function threeDWritePixel(data, x, y, rgb) {
    if (threeDWidth === threeDViewport.width &&
        threeDHeight === threeDViewport.height) {
      const offset = ((threeDViewport.y + y) * DISPLAY_WIDTH +
        threeDViewport.x + x) * 4;
      data[offset] = rgb[0];
      data[offset + 1] = rgb[1];
      data[offset + 2] = rgb[2];
      data[offset + 3] = 255;
      return;
    }

    if (threeDScale2x) {
      const outputX = threeDViewport.x + (x << 1);
      const outputY = threeDViewport.y + (y << 1);
      for (let outputRow = 0; outputRow < 2; outputRow += 1) {
        const offset = ((outputY + outputRow) * DISPLAY_WIDTH + outputX) * 4;
        data[offset] = rgb[0];
        data[offset + 1] = rgb[1];
        data[offset + 2] = rgb[2];
        data[offset + 3] = 255;
        data[offset + 4] = rgb[0];
        data[offset + 5] = rgb[1];
        data[offset + 6] = rgb[2];
        data[offset + 7] = 255;
      }
      return;
    }

    const left = threeDViewport.x +
      Math.floor(x * threeDViewport.width / threeDWidth);
    const top = threeDViewport.y +
      Math.floor(y * threeDViewport.height / threeDHeight);
    const right = threeDViewport.x +
      Math.ceil((x + 1) * threeDViewport.width / threeDWidth) - 1;
    const bottom = threeDViewport.y +
      Math.ceil((y + 1) * threeDViewport.height / threeDHeight) - 1;
    for (let outputY = top; outputY <= bottom; outputY += 1) {
      for (let outputX = left; outputX <= right; outputX += 1) {
        const offset = (outputY * DISPLAY_WIDTH + outputX) * 4;
        data[offset] = rgb[0];
        data[offset + 1] = rgb[1];
        data[offset + 2] = rgb[2];
        data[offset + 3] = 255;
      }
    }
  }

  function threeDRasterTriangle(first, second, third, color) {
    const area = threeDEdge(first.x, first.y, second.x, second.y,
                            third.x, third.y);
    const minX = Math.min(first.x, second.x, third.x);
    const maxX = Math.max(first.x, second.x, third.x);
    const minY = Math.min(first.y, second.y, third.y);
    const maxY = Math.max(first.y, second.y, third.y);
    if (!Number.isFinite(area) || area <= 0.000001 ||
        !Number.isFinite(minX) || !Number.isFinite(maxX) ||
        !Number.isFinite(minY) || !Number.isFinite(maxY) ||
        maxX < 0 || maxY < 0 || minX >= threeDWidth || minY >= threeDHeight) {
      return false;
    }
    const left = minX <= 0 ? 0 : Math.floor(minX);
    const right = maxX >= threeDWidth ? threeDWidth - 1 : Math.ceil(maxX) - 1;
    const top = minY <= 0 ? 0 : Math.floor(minY);
    const bottom = maxY >= threeDHeight ? threeDHeight - 1 : Math.ceil(maxY) - 1;
    if (left > right || top > bottom) return false;

    const firstXFixed = first.xFixed;
    const firstYFixed = first.yFixed;
    const secondXFixed = second.xFixed;
    const secondYFixed = second.yFixed;
    const thirdXFixed = third.xFixed;
    const thirdYFixed = third.yFixed;
    const fixedArea = threeDFixedEdge(
      firstXFixed, firstYFixed, secondXFixed, secondYFixed,
      thirdXFixed, thirdYFixed
    );
    if (fixedArea <= 0) return false;

    const inverseArea = 1 / area;
    const inverseZAtStart = (
      threeDEdge(second.x, second.y, third.x, third.y,
        left + 0.5, top + 0.5) * first.inverseZ +
      threeDEdge(third.x, third.y, first.x, first.y,
        left + 0.5, top + 0.5) * second.inverseZ +
      threeDEdge(first.x, first.y, second.x, second.y,
        left + 0.5, top + 0.5) * third.inverseZ
    ) * inverseArea;
    const inverseZStepX = (
      (third.y - second.y) * first.inverseZ +
      (first.y - third.y) * second.inverseZ +
      (second.y - first.y) * third.inverseZ
    ) * inverseArea;
    const inverseZStepY = (
      (second.x - third.x) * first.inverseZ +
      (third.x - first.x) * second.inverseZ +
      (first.x - second.x) * third.inverseZ
    ) * inverseArea;
    const inverseZStepXFixed = Math.round(inverseZStepX * THREE_D_FIXED_ONE);
    const inverseZStepYFixed = Math.round(inverseZStepY * THREE_D_FIXED_ONE);
    let inverseZRow = Math.round(inverseZAtStart * THREE_D_FIXED_ONE);
    const rgb = rgb565ToRgb(color);
    const image = ensureThreeDImage();
    const data = image.data;
    let wrotePixel = false;
    const edge0Step = (thirdYFixed - secondYFixed) * THREE_D_FIXED_ONE;
    const edge1Step = (firstYFixed - thirdYFixed) * THREE_D_FIXED_ONE;
    const edge2Step = (secondYFixed - firstYFixed) * THREE_D_FIXED_ONE;
    const step0Y = (secondXFixed - thirdXFixed) * THREE_D_FIXED_ONE;
    const step1Y = (thirdXFixed - firstXFixed) * THREE_D_FIXED_ONE;
    const step2Y = (firstXFixed - secondXFixed) * THREE_D_FIXED_ONE;
    // Outside this bound Number products/sums can round differently when
    // accumulated. Preserve the original per-row evaluation for those inputs.
    const exactEdges = threeDTriangleMode !== 0 && Math.max(Math.abs(firstXFixed), Math.abs(firstYFixed),
      Math.abs(secondXFixed), Math.abs(secondYFixed), Math.abs(thirdXFixed),
      Math.abs(thirdYFixed)) <= 512 * THREE_D_FIXED_ONE;
    const exactDepth = Math.abs(inverseZRow) + Math.abs(inverseZStepXFixed) * (right - left + 1) +
      Math.abs(inverseZStepYFixed) * (bottom - top + 1) <= 2 ** 52;
    const mode = exactEdges && exactDepth ? threeDTriangleMode : 0;
    const sampleX = left * THREE_D_FIXED_ONE + THREE_D_FIXED_HALF;
    const firstSampleY = top * THREE_D_FIXED_ONE + THREE_D_FIXED_HALF;
    let row0 = mode ? threeDFixedEdge(secondXFixed, secondYFixed, thirdXFixed, thirdYFixed, sampleX, firstSampleY) : 0;
    let row1 = mode ? threeDFixedEdge(thirdXFixed, thirdYFixed, firstXFixed, firstYFixed, sampleX, firstSampleY) : 0;
    let row2 = mode ? threeDFixedEdge(firstXFixed, firstYFixed, secondXFixed, secondYFixed, sampleX, firstSampleY) : 0;
    for (let pixelY = top; pixelY <= bottom; pixelY += 1) {
      const sampleY = pixelY * THREE_D_FIXED_ONE + THREE_D_FIXED_HALF;
      let edge0 = mode ? row0 : threeDFixedEdge(secondXFixed, secondYFixed, thirdXFixed, thirdYFixed, sampleX, sampleY);
      let edge1 = mode ? row1 : threeDFixedEdge(thirdXFixed, thirdYFixed, firstXFixed, firstYFixed, sampleX, sampleY);
      let edge2 = mode ? row2 : threeDFixedEdge(firstXFixed, firstYFixed, secondXFixed, secondYFixed, sampleX, sampleY);
      let inverseZ = inverseZRow;
      let begin = 0, end = right - left;
      if (mode === 2 && right - left >= 15) {
        if (edge0Step > 0) begin = Math.max(begin, Math.ceil(-edge0 / edge0Step));
        else if (edge0Step < 0) end = Math.min(end, Math.floor(edge0 / -edge0Step));
        else if (edge0 < 0) end = -1;
        if (edge1Step > 0) begin = Math.max(begin, Math.ceil(-edge1 / edge1Step));
        else if (edge1Step < 0) end = Math.min(end, Math.floor(edge1 / -edge1Step));
        else if (edge1 < 0) end = -1;
        if (edge2Step > 0) begin = Math.max(begin, Math.ceil(-edge2 / edge2Step));
        else if (edge2Step < 0) end = Math.min(end, Math.floor(edge2 / -edge2Step));
        else if (edge2 < 0) end = -1;
        edge0 += edge0Step * begin;
        edge1 += edge1Step * begin;
        edge2 += edge2Step * begin;
        inverseZ += inverseZStepXFixed * begin;
      }
      if (mode === 3 && right - left >= 15) {
        for (let pixelX = left; pixelX <= right;) {
          const count = Math.min(8, right - pixelX + 1);
          const last0 = edge0 + edge0Step * (count - 1);
          const last1 = edge1 + edge1Step * (count - 1);
          const last2 = edge2 + edge2Step * (count - 1);
          const outside = (edge0 < 0 && last0 < 0) || (edge1 < 0 && last1 < 0) || (edge2 < 0 && last2 < 0);
          const inside = edge0 >= 0 && last0 >= 0 && edge1 >= 0 && last1 >= 0 && edge2 >= 0 && last2 >= 0;
          if (outside) {
            edge0 += edge0Step * count; edge1 += edge1Step * count; edge2 += edge2Step * count;
            inverseZ += inverseZStepXFixed * count;
            pixelX += count;
          } else if (inside) {
            for (let n = 0; n < count; n += 1, pixelX += 1) {
              if (inverseZ > 0) {
                const offset = pixelY * threeDWidth + pixelX;
                const depth = threeDDepthValue(inverseZ);
                if (depth > threeDDepthBuffer[offset]) {
                  threeDDepthBuffer[offset] = depth;
                  threeDWritePixel(data, pixelX, pixelY, rgb);
                  wrotePixel = true;
                }
              }
              inverseZ += inverseZStepXFixed;
            }
            edge0 += edge0Step * count; edge1 += edge1Step * count; edge2 += edge2Step * count;
          } else {
            for (let n = 0; n < count; n += 1, pixelX += 1) {
              if (edge0 >= 0 && edge1 >= 0 && edge2 >= 0 && inverseZ > 0) {
                const offset = pixelY * threeDWidth + pixelX;
                const depth = threeDDepthValue(inverseZ);
                if (depth > threeDDepthBuffer[offset]) {
                  threeDDepthBuffer[offset] = depth;
                  threeDWritePixel(data, pixelX, pixelY, rgb);
                  wrotePixel = true;
                }
              }
              edge0 += edge0Step; edge1 += edge1Step; edge2 += edge2Step;
              inverseZ += inverseZStepXFixed;
            }
          }
        }
      } else {
        for (let pixelX = left + begin; pixelX <= left + end; pixelX += 1) {
          if (edge0 >= 0 && edge1 >= 0 && edge2 >= 0 && inverseZ > 0) {
            const offset = pixelY * threeDWidth + pixelX;
            const depth = threeDDepthValue(inverseZ);
            if (depth > threeDDepthBuffer[offset]) {
              threeDDepthBuffer[offset] = depth;
              threeDWritePixel(data, pixelX, pixelY, rgb);
              wrotePixel = true;
            }
          }
          edge0 += edge0Step; edge1 += edge1Step; edge2 += edge2Step;
          inverseZ += inverseZStepXFixed;
        }
      }
      if (mode) { row0 += step0Y; row1 += step1Y; row2 += step2Y; }
      inverseZRow += inverseZStepYFixed;
    }
    if (wrotePixel) threeDImageDirty = true;
    return true;
  }

  function threeDFixedPixelCoordinate(coordinate) {
    if (coordinate >= 0) {
      return Math.floor((coordinate + THREE_D_FIXED_HALF) /
        THREE_D_FIXED_ONE);
    }
    return -Math.floor((-coordinate + THREE_D_FIXED_HALF) /
      THREE_D_FIXED_ONE);
  }

  function threeDLineMinorAt(step, major, minor) {
    const bias = Math.floor((major - 1) / 2);
    const value = step * minor + bias;
    if (Number.isSafeInteger(value)) {
      return [Math.floor(value / major), value % major];
    }
    const exact = BigInt(step) * BigInt(minor) + BigInt(bias);
    return [Number(exact / BigInt(major)), Number(exact % BigInt(major))];
  }

  function threeDRasterLine(first, second, color, depthTest) {
    let x0 = threeDFixedPixelCoordinate(first.xFixed);
    let y0 = threeDFixedPixelCoordinate(first.yFixed);
    const x1 = threeDFixedPixelCoordinate(second.xFixed);
    const y1 = threeDFixedPixelCoordinate(second.yFixed);
    const deltaX = x1 - x0;
    const deltaY = y1 - y0;
    const absoluteX = Math.abs(deltaX);
    const absoluteY = Math.abs(deltaY);
    const steps = Math.max(absoluteX, absoluteY);
    const stepX = deltaX < 0 ? -1 : 1;
    const stepY = deltaY < 0 ? -1 : 1;
    let error = absoluteX - absoluteY;
    let inverseZ = first.inverseZFixed;
    const inverseZStep = steps === 0 ? 0 : Math.trunc(
      (second.inverseZFixed - first.inverseZFixed) / steps
    );
    const minX = Math.max(0, Math.min(x0, x1));
    const maxX = Math.min(threeDWidth - 1, Math.max(x0, x1));
    const minY = Math.max(0, Math.min(y0, y1));
    const maxY = Math.min(threeDHeight - 1, Math.max(y0, y1));
    const rgb = rgb565ToRgb(color);
    if (maxX < 0 || maxY < 0 || minX >= threeDWidth ||
        minY >= threeDHeight) {
      return;
    }
    const data = ensureThreeDImage().data;
    let wrotePixel = false;
    let begin = 0, end = steps;
    if (threeDLineClip && steps > 0) {
      const xMajor = absoluteX >= absoluteY;
      const origin = xMajor ? x0 : y0;
      const direction = xMajor ? stepX : stepY;
      const limit = (xMajor ? threeDWidth : threeDHeight) - 1;
      begin = Math.max(0, direction > 0 ? -origin : origin - limit);
      end = Math.min(steps, direction > 0 ? limit - origin : origin);
      if (begin > end) return;
      if (begin > 0) {
        const [moved, rest] = threeDLineMinorAt(begin, steps, xMajor ? absoluteY : absoluteX);
        const bias = Math.floor((steps - 1) / 2);
        x0 += stepX * (xMajor ? begin : moved);
        y0 += stepY * (xMajor ? moved : begin);
        error += xMajor ? bias - rest : rest - bias;
        inverseZ += begin * inverseZStep;
      }
    }
    for (let sample = begin; ; sample++) {
      if (x0 >= 0 && y0 >= 0 && x0 < threeDWidth && y0 < threeDHeight &&
          (!depthTest || inverseZ > 0)) {
        const offset = y0 * threeDWidth + x0;
        if (!depthTest) {
          threeDWritePixel(data, x0, y0, rgb);
          wrotePixel = true;
        } else {
          const depth = threeDDepthValue(inverseZ);
          if (depth > threeDDepthBuffer[offset]) {
            threeDDepthBuffer[offset] = depth;
            threeDWritePixel(data, x0, y0, rgb);
            wrotePixel = true;
          }
        }
      }
      if (sample === end) break;

      const doubledError = error * 2;
      if (doubledError > -absoluteY) {
        error -= absoluteY;
        x0 += stepX;
      }
      if (doubledError < absoluteX) {
        error += absoluteX;
        y0 += stepY;
      }
      inverseZ += inverseZStep;
    }
    if (wrotePixel) threeDImageDirty = true;
  }

  function threeDTriangleNeedsClipping(input) {
    return input.some((vertex) => vertex.z < threeDCamera.nearClip ||
      vertex.z > threeDCamera.farClip);
  }

  function threeDClipSegmentZ(first, second) {
    const deltaZ = second.z - first.z;
    let start = 0;
    let end = 1;
    if (deltaZ === 0) {
      if (first.z < threeDCamera.nearClip ||
          first.z > threeDCamera.farClip) return null;
    } else if (deltaZ > 0) {
      start = Math.max(start,
        (threeDCamera.nearClip - first.z) / deltaZ);
      end = Math.min(end,
        (threeDCamera.farClip - first.z) / deltaZ);
    } else {
      start = Math.max(start,
        (threeDCamera.farClip - first.z) / deltaZ);
      end = Math.min(end,
        (threeDCamera.nearClip - first.z) / deltaZ);
    }
    if (start > end) return null;
    return [
      {
        x: first.x + (second.x - first.x) * start,
        y: first.y + (second.y - first.y) * start,
        z: first.z + deltaZ * start
      },
      {
        x: first.x + (second.x - first.x) * end,
        y: first.y + (second.y - first.y) * end,
        z: first.z + deltaZ * end
      }
    ];
  }

  function threeDRenderFloatLine(first, second, color, depthTest) {
    if (![first.x, first.y, first.z, second.x, second.y, second.z]
      .every((value) => Number.isFinite(value))) return false;
    const clipped = threeDClipSegmentZ(first, second);
    if (clipped === null) return true;
    const projectedFirst = threeDProjectVertex(clipped[0]);
    const projectedSecond = threeDProjectVertex(clipped[1]);
    if (![projectedFirst.x, projectedFirst.y, projectedFirst.inverseZ,
          projectedSecond.x, projectedSecond.y, projectedSecond.inverseZ]
      .every((value) => Number.isFinite(value))) return true;
    threeDRasterLine(projectedFirst, projectedSecond, color, depthTest);
    return true;
  }

  function renderFloatTriangle(input, color) {
    if (input[0].z > 0 && input[1].z > 0 && input[2].z > 0) {
      const projectedArea = threeDProjectedAreaNumerator(
        input[0], input[1], input[2]
      );
      if (Number.isFinite(projectedArea) && projectedArea <= 0) return false;
    }
    let polygon = input;
    if (threeDTriangleNeedsClipping(input)) {
      polygon = threeDClipZ(input, threeDCamera.nearClip, true);
      if (polygon.length < 3) return false;
      polygon = threeDClipZ(polygon, threeDCamera.farClip, false);
      if (polygon.length < 3) return false;
    }
    let rendered = false;
    const first = threeDProjectVertex(polygon[0]);
    if (!Number.isFinite(first.x) || !Number.isFinite(first.y) ||
        !Number.isFinite(first.inverseZ)) return false;
    for (let index = 1; index + 1 < polygon.length; index += 1) {
      rendered = threeDRasterTriangle(
        first,
        threeDProjectVertex(polygon[index]),
        threeDProjectVertex(polygon[index + 1]), color
      ) || rendered;
    }
    return rendered;
  }

  function threeDFixedVertexInsideZ(vertex) {
    const z = vertex.z / THREE_D_FIXED_ONE;
    return z >= threeDCamera.nearClip && z <= threeDCamera.farClip;
  }

  function renderFixedTriangle(input, color) {
    const floatInput = input.map((vertex) => threeDVertexFromFixed(vertex));
    if (!input.every((vertex) => threeDFixedVertexInsideZ(vertex))) {
      return renderFloatTriangle(floatInput, color);
    }
    const projectedArea = threeDProjectedAreaNumerator(
      floatInput[0], floatInput[1], floatInput[2]
    );
    if (Number.isFinite(projectedArea) && projectedArea <= 0) return false;
    return threeDRasterTriangle(
      threeDProjectSharedVertex(input[0]),
      threeDProjectSharedVertex(input[1]),
      threeDProjectSharedVertex(input[2]), color
    );
  }

  function renderFixedLine(first, second, color, depthTest) {
    if (threeDFixedVertexInsideZ(first) &&
        threeDFixedVertexInsideZ(second)) {
      threeDRasterLine(
        threeDProjectSharedVertex(first),
        threeDProjectSharedVertex(second), color, depthTest
      );
      return true;
    }
    return threeDRenderFloatLine(
      threeDVertexFromFixed(first), threeDVertexFromFixed(second),
      color, depthTest
    );
  }

  function threeDFixedTriangleInputsSupported(values) {
    if (!threeDFixedValueSupported(threeDCamera.x) ||
        !threeDFixedValueSupported(threeDCamera.y) ||
        !threeDFixedValueSupported(threeDCamera.z)) return false;
    return values.every((value) => threeDFixedValueSupported(value));
  }

  function render3DTriangle(x1, y1, z1, x2, y2, z2, x3, y3, z3, color) {
    const values = [x1, y1, z1, x2, y2, z2, x3, y3, z3];
    if (threeDFixedTriangleInputsSupported(values)) {
      return renderFixedTriangle([
        threeDTransformVertexFixed(x1, y1, z1),
        threeDTransformVertexFixed(x2, y2, z2),
        threeDTransformVertexFixed(x3, y3, z3)
      ], color);
    }
    return renderFloatTriangle([
      threeDTransformVertex(x1, y1, z1),
      threeDTransformVertex(x2, y2, z2),
      threeDTransformVertex(x3, y3, z3)
    ], color);
  }

  function validate3DTriangleValues(values) {
    for (let index = 0; index < 9; index += 1) {
      if (!Number.isFinite(values[index])) {
        throw new Error('3D coordinates must be finite numbers');
      }
    }
    if (!Number.isInteger(values[9]) || values[9] < 0 || values[9] > 0xffff) {
      throw new Error('3D color must be an RGB565 integer');
    }
  }

  function draw3DTriangle(x1, y1, z1, x2, y2, z2, x3, y3, z3, color) {
    if (!threeDFrameActive) throw new Error('3D frame not begun');
    const values = [x1, y1, z1, x2, y2, z2, x3, y3, z3, color]
      .map((value, index) => index === 9 ? value : Number(value));
    validate3DTriangleValues(values);
    render3DTriangle(
      values[0], values[1], values[2], values[3], values[4], values[5],
      values[6], values[7], values[8], values[9]
    );
    return true;
  }

  function draw3DTriangles(triangles) {
    if (!threeDFrameActive) throw new Error('3D frame not begun');
    if (!Array.isArray(triangles) || triangles.length % 10 !== 0) {
      throw new Error('3D triangle batch must contain 10-value records');
    }
    for (let offset = 0; offset < triangles.length; offset += 10) {
      const values = triangles.slice(offset, offset + 10)
        .map((value, index) => index === 9 ? value : Number(value));
      validate3DTriangleValues(values);
      render3DTriangle(
        values[0], values[1], values[2], values[3], values[4], values[5],
        values[6], values[7], values[8], values[9]
      );
    }
    return true;
  }

  function validateGeometry(vertices, indices, wireframe) {
    const values = vertices.map(Number);
    if (values.some(value => !Number.isFinite(value))) {
      throw new Error(wireframe ? '3D wireframe vertices must be finite numbers' : '3D mesh vertices must be finite numbers');
    }
    const count = values.length / 3;
    if (count > THREE_D_INDEXED_MAX_VERTICES) {
      throw new Error(wireframe ? '3D wireframe has too many vertices' : '3D indexed mesh has too many vertices');
    }
    for (const index of indices) {
      if (!Number.isInteger(index) || index < 0 || index >= count) {
        throw new Error(wireframe ? '3D wireframe edge index is out of range' : '3D mesh index is out of range');
      }
    }
    return values;
  }

  function draw3DIndexedMesh(vertices, indices, colors) {
    if (!threeDFrameActive) throw new Error('3D frame not begun');
    if (!Array.isArray(vertices) || vertices.length % 3 !== 0 ||
        !Array.isArray(indices) || indices.length % 3 !== 0 ||
        !Array.isArray(colors) || colors.length !== indices.length / 3) {
      throw new Error('invalid 3D indexed mesh arrays');
    }
    const vertexValues = validateGeometry(vertices, indices, false);
    for (const color of colors) {
      if (!Number.isInteger(color) || color < 0 || color > 0xffff) {
        throw new Error('3D mesh color must be an RGB565 integer');
      }
    }
    return render3DIndexedMesh(vertexValues, indices, colors);
  }

  function prepare3DVertices(vertexValues) {
    const vertexCount = vertexValues.length / 3;
    const useFixed = threeDFixedTriangleInputsSupported(vertexValues);
    const transformed = new Array(vertexCount);
    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      const offset = vertex * 3;
      transformed[vertex] = useFixed
        ? threeDTransformVertexFixed(
          vertexValues[offset], vertexValues[offset + 1], vertexValues[offset + 2]
        )
        : threeDTransformVertex(
          vertexValues[offset], vertexValues[offset + 1], vertexValues[offset + 2]
        );
    }
    return { useFixed, transformed };
  }

  function render3DIndexedMesh(vertexValues, indices, colors, prepared = null) {
    if (indices.length === 0) return true;

    const { useFixed, transformed } = prepared || prepare3DVertices(vertexValues);
    for (let triangle = 0; triangle < colors.length; triangle += 1) {
      const offset = triangle * 3;
      const first = transformed[indices[offset]];
      const second = transformed[indices[offset + 1]];
      const third = transformed[indices[offset + 2]];
      useFixed
        ? renderFixedTriangle([first, second, third], colors[triangle])
        : renderFloatTriangle([first, second, third], colors[triangle]);
    }
    return true;
  }

  function draw3DWireframe(vertices, edges, color, depthTest = true) {
    if (!threeDFrameActive) throw new Error('3D frame not begun');
    if (!Array.isArray(vertices) || vertices.length % 3 !== 0 ||
        !Array.isArray(edges) || edges.length % 2 !== 0) {
      throw new Error('3D wireframe arrays must contain XYZ and edge pairs');
    }
    if (!Number.isInteger(color) || color < 0 || color > 0xffff) {
      throw new Error('wireframe color must be an RGB565 integer');
    }
    const vertexValues = validateGeometry(vertices, edges, true);
    return render3DWireframe(vertexValues, edges, color, depthTest);
  }

  function render3DWireframe(vertexValues, edges, color, depthTest, prepared = null) {
    if (edges.length === 0) return true;

    const { useFixed, transformed } = prepared || prepare3DVertices(vertexValues);
    for (let edge = 0; edge < edges.length; edge += 2) {
      const first = transformed[edges[edge]];
      const second = transformed[edges[edge + 1]];
      if (useFixed) {
        renderFixedLine(first, second, color, depthTest);
      } else {
        threeDRenderFloatLine(first, second, color, depthTest);
      }
    }
    return true;
  }

  function modelNumbers(values) {
    if (!Array.isArray(values)) throw new Error('model values must be an Array');
    for (const value of values) {
      if (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > 32768) {
        throw new Error('model values must be finite and within +/-32768');
      }
    }
  }

  function create3DModel(vertices, indices, colors, edges, color, depthTest) {
    modelNumbers(vertices);
    const count = vertices.length / 3;
    if (!Number.isInteger(count) || count < 1 || count > THREE_D_INDEXED_MAX_VERTICES ||
        !Array.isArray(indices) || indices.length % 3 || indices.length > 3072 ||
        !Array.isArray(colors) || colors.length !== indices.length / 3 ||
        !Array.isArray(edges) || edges.length % 2 || edges.length > 4096 ||
        !Number.isInteger(color) || color < 0 || color > 65535 ||
        typeof depthTest !== 'boolean') throw new Error('invalid model data');
    for (const index of [...indices, ...edges]) {
      if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error('invalid model index');
    }
    for (const value of colors) {
      if (!Number.isInteger(value) || value < 0 || value > 65535) throw new Error('invalid model color');
    }
    const model = {
      kind: 'model', source: Float32Array.from(vertices, Number),
      world: new Float32Array(vertices.length), indices: Uint16Array.from(indices),
      colors: Uint16Array.from(colors), edges: Uint16Array.from(edges), color, depthTest
    };
    return retainAsset(model, model.source.byteLength + model.world.byteLength +
      model.indices.byteLength + model.colors.byteLength + model.edges.byteLength);
  }

  function draw3DModel(id, transforms) {
    const model = assetHandle(id);
    if (!model || model.kind !== 'model') throw new Error('invalid model handle');
    modelNumbers(transforms);
    if (transforms.length % 9 || transforms.length > 128 * 9) throw new Error('invalid model instances');
    if (transforms.length === 0) return true;
    if (!threeDFrameActive) return false;
    // Match the native float storage and operation order. No model geometry
    // crosses the Ruby bridge or is revalidated during steady-state drawing.
    const f = Math.fround;
    for (let offset = 0; offset < transforms.length; offset += 9) {
      const tx=f(Number(transforms[offset])), ty=f(Number(transforms[offset+1])), tz=f(Number(transforms[offset+2]));
      const yaw=f(Number(transforms[offset+3])), pitch=f(Number(transforms[offset+4])), roll=f(Number(transforms[offset+5]));
      const sx=f(Number(transforms[offset+6])), sy=f(Number(transforms[offset+7])), sz=f(Number(transforms[offset+8]));
      const ys=f(Math.sin(yaw)), yc=f(Math.cos(yaw));
      const ps=f(Math.sin(pitch)), pc=f(Math.cos(pitch));
      const rs=f(Math.sin(roll)), rc=f(Math.cos(roll));
      for (let i=0; i<model.source.length; i+=3) {
        const x=f(model.source[i]*sx), y=f(model.source[i+1]*sy), z=f(model.source[i+2]*sz);
        const rx=f(f(x*yc)-f(z*ys));
        let rz=f(f(x*ys)+f(z*yc));
        const ry=f(f(y*pc)-f(rz*ps));
        rz=f(f(y*ps)+f(rz*pc));
        model.world[i]=f(f(tx+f(rx*rc))-f(ry*rs));
        model.world[i+1]=f(f(ty+f(rx*rs))+f(ry*rc));
        model.world[i+2]=f(tz+rz);
      }
      // Preparation lives only until this instance's surface and edges finish.
      const prepared = threeDModelShared && model.indices.length && model.edges.length
        ? prepare3DVertices(model.world) : null;
      render3DIndexedMesh(model.world, model.indices, model.colors, prepared);
      render3DWireframe(model.world, model.edges, model.color, model.depthTest, prepared);
    }
    return true;
  }

  function endFrame() {
    flushThreeDImage();
    threeDFrameActive = false;
  }

  const api = {
    threeDBeginFrame,
    set3DViewport,
    set3DResolution,
    set3DCamera,
    draw3DTriangle,
    draw3DTriangles,
    draw3DIndexedMesh,
    draw3DWireframe,
    create3DModel,
    draw3DModel,
    create3DModelJSON(data) { return create3DModel(...JSON.parse(data)); },
    draw3DModelJSON(id, transforms) { return draw3DModel(id, JSON.parse(transforms)); },
  };
  return { api, beforeCanvasDraw, discardThreeDImage, endFrame };
};
