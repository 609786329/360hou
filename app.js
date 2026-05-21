(() => {
  "use strict";

  const canvas = document.getElementById("panoCanvas");
  const viewer = document.getElementById("viewer");
  const emptyState = document.getElementById("emptyState");
  const imageStatus = document.getElementById("imageStatus");
  const imageInput = document.getElementById("imageInput");
  const playToggle = document.getElementById("playToggle");
  const resetView = document.getElementById("resetView");
  const fullScreen = document.getElementById("fullScreen");

  const sliders = {
    speed: document.getElementById("speed"),
    brightness: document.getElementById("brightness"),
    contrast: document.getElementById("contrast"),
    saturation: document.getElementById("saturation"),
    sharpness: document.getElementById("sharpness"),
  };

  const outputs = {
    speed: document.getElementById("speedValue"),
    brightness: document.getElementById("brightnessValue"),
    contrast: document.getElementById("contrastValue"),
    saturation: document.getElementById("saturationValue"),
    sharpness: document.getElementById("sharpnessValue"),
  };

  const gl =
    canvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    }) ||
    canvas.getContext("webgl", {
      alpha: false,
      antialias: true,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });

  if (!gl) {
    setStatus("当前浏览器不支持 WebGL，无法预览 360° 全景图。", true);
    return;
  }

  const vertexSource = `
    attribute vec2 a_position;
    varying vec2 v_screenUv;

    void main() {
      v_screenUv = a_position * 0.5 + 0.5;
      gl_Position = vec4(a_position, 0.0, 1.0);
    }
  `;

  const fragmentSource = `
    precision highp float;

    uniform sampler2D u_image;
    uniform vec2 u_resolution;
    uniform vec2 u_texel;
    uniform float u_yaw;
    uniform float u_pitch;
    uniform float u_fov;
    uniform float u_brightness;
    uniform float u_contrast;
    uniform float u_saturation;
    uniform float u_sharpness;

    varying vec2 v_screenUv;

    const float PI = 3.141592653589793;
    const float TWO_PI = 6.283185307179586;

    vec3 rotateX(vec3 point, float angle) {
      float c = cos(angle);
      float s = sin(angle);
      return vec3(point.x, c * point.y - s * point.z, s * point.y + c * point.z);
    }

    vec3 rotateY(vec3 point, float angle) {
      float c = cos(angle);
      float s = sin(angle);
      return vec3(c * point.x - s * point.z, point.y, s * point.x + c * point.z);
    }

    vec4 samplePano(vec2 uv) {
      return texture2D(u_image, vec2(fract(uv.x), clamp(uv.y, 0.0, 1.0)));
    }

    void main() {
      vec2 screen = v_screenUv * 2.0 - 1.0;
      float aspect = u_resolution.x / max(u_resolution.y, 1.0);
      float focal = 1.0 / tan(u_fov * 0.5);
      vec3 ray = normalize(vec3(screen.x * aspect, screen.y, -focal));

      ray = rotateX(ray, u_pitch);
      ray = rotateY(ray, u_yaw);

      float lon = atan(ray.x, -ray.z);
      float lat = asin(clamp(ray.y, -1.0, 1.0));
      vec2 panoUv = vec2(lon / TWO_PI + 0.5, 0.5 - lat / PI);

      vec3 color = samplePano(panoUv).rgb;

      if (u_sharpness > 0.001) {
        vec3 left = samplePano(panoUv - vec2(u_texel.x, 0.0)).rgb;
        vec3 right = samplePano(panoUv + vec2(u_texel.x, 0.0)).rgb;
        vec3 up = samplePano(panoUv - vec2(0.0, u_texel.y)).rgb;
        vec3 down = samplePano(panoUv + vec2(0.0, u_texel.y)).rgb;
        vec3 detail = color * 4.0 - left - right - up - down;
        color += detail * u_sharpness * 0.65;
      }

      color *= u_brightness;
      color = (color - 0.5) * u_contrast + 0.5;

      float gray = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(vec3(gray), color, u_saturation);

      gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
    }
  `;

  const program = createProgram(vertexSource, fragmentSource);
  const positionLocation = gl.getAttribLocation(program, "a_position");
  const uniforms = {
    image: gl.getUniformLocation(program, "u_image"),
    resolution: gl.getUniformLocation(program, "u_resolution"),
    texel: gl.getUniformLocation(program, "u_texel"),
    yaw: gl.getUniformLocation(program, "u_yaw"),
    pitch: gl.getUniformLocation(program, "u_pitch"),
    fov: gl.getUniformLocation(program, "u_fov"),
    brightness: gl.getUniformLocation(program, "u_brightness"),
    contrast: gl.getUniformLocation(program, "u_contrast"),
    saturation: gl.getUniformLocation(program, "u_saturation"),
    sharpness: gl.getUniformLocation(program, "u_sharpness"),
  };

  const positionBuffer = gl.createBuffer();
  const texture = gl.createTexture();
  const state = {
    yaw: 0,
    pitch: 0,
    fov: degreesToRadians(76),
    speed: 8,
    brightness: 1,
    contrast: 1,
    saturation: 1,
    sharpness: 0,
    paused: false,
    dragging: false,
    imageLoaded: false,
    textureWidth: 1,
    textureHeight: 1,
  };

  const pointer = {
    id: null,
    x: 0,
    y: 0,
  };

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.uniform1i(uniforms.image, 0);

  uploadTexture(createDemoPanorama(), "演示画面", false);
  bindControls();
  bindPointerControls();
  bindUploadControls();
  bindDropControls();
  bindResize();

  let lastTime = performance.now();
  requestAnimationFrame(render);

  function bindControls() {
    bindRange("speed", (value) => {
      state.speed = value;
      outputs.speed.textContent = `${value}°/s`;
    });

    bindRange("brightness", (value) => {
      state.brightness = value / 100;
      outputs.brightness.textContent = `${value}%`;
    });

    bindRange("contrast", (value) => {
      state.contrast = value / 100;
      outputs.contrast.textContent = `${value}%`;
    });

    bindRange("saturation", (value) => {
      state.saturation = value / 100;
      outputs.saturation.textContent = `${value}%`;
    });

    bindRange("sharpness", (value) => {
      state.sharpness = value / 100;
      outputs.sharpness.textContent = `${value}%`;
    });

    playToggle.addEventListener("click", () => {
      setPaused(!state.paused);
    });

    resetView.addEventListener("click", () => {
      state.yaw = 0;
      state.pitch = 0;
      state.fov = degreesToRadians(76);
    });

    fullScreen.addEventListener("click", () => {
      if (document.fullscreenElement) {
        document.exitFullscreen();
        return;
      }

      viewer.requestFullscreen?.();
    });

    document.addEventListener("fullscreenchange", () => {
      const active = Boolean(document.fullscreenElement);
      fullScreen.title = active ? "退出全屏" : "全屏";
      fullScreen.setAttribute("aria-label", active ? "退出全屏" : "进入全屏");
    });
  }

  function bindRange(name, onChange) {
    const slider = sliders[name];
    const update = () => {
      const value = Number(slider.value);
      const min = Number(slider.min);
      const max = Number(slider.max);
      const fill = ((value - min) / (max - min)) * 100;
      slider.style.setProperty("--fill", `${fill}%`);
      onChange(value);
    };

    slider.addEventListener("input", update);
    update();
  }

  function bindPointerControls() {
    viewer.addEventListener("pointerdown", (event) => {
      if (event.target.closest("label, button, input")) return;

      state.dragging = true;
      pointer.id = event.pointerId;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      viewer.classList.add("is-dragging");
      viewer.setPointerCapture(event.pointerId);
    });

    viewer.addEventListener("pointermove", (event) => {
      if (!state.dragging || pointer.id !== event.pointerId) return;

      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      pointer.x = event.clientX;
      pointer.y = event.clientY;

      state.yaw -= dx * 0.0048;
      state.pitch += dy * 0.0048;
      state.pitch = clamp(state.pitch, degreesToRadians(-86), degreesToRadians(86));
    });

    const stopDrag = (event) => {
      if (pointer.id !== event.pointerId) return;

      state.dragging = false;
      pointer.id = null;
      viewer.classList.remove("is-dragging");
    };

    viewer.addEventListener("pointerup", stopDrag);
    viewer.addEventListener("pointercancel", stopDrag);
    viewer.addEventListener("lostpointercapture", () => {
      state.dragging = false;
      pointer.id = null;
      viewer.classList.remove("is-dragging");
    });

    viewer.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        state.fov += event.deltaY * 0.0009;
        state.fov = clamp(state.fov, degreesToRadians(34), degreesToRadians(104));
      },
      { passive: false },
    );
  }

  function bindUploadControls() {
    imageInput.addEventListener("change", () => {
      const [file] = imageInput.files;
      if (file) loadImageFile(file);
      imageInput.value = "";
    });
  }

  function bindDropControls() {
    viewer.addEventListener("dragover", (event) => {
      event.preventDefault();
      viewer.classList.add("is-drop-target");
    });

    viewer.addEventListener("dragleave", (event) => {
      if (!viewer.contains(event.relatedTarget)) {
        viewer.classList.remove("is-drop-target");
      }
    });

    viewer.addEventListener("drop", (event) => {
      event.preventDefault();
      viewer.classList.remove("is-drop-target");

      const [file] = event.dataTransfer.files;
      if (!file) return;

      if (!file.type.startsWith("image/")) {
        setStatus("请选择图片文件。", true);
        return;
      }

      loadImageFile(file);
    });
  }

  function bindResize() {
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);

    if ("ResizeObserver" in window) {
      const observer = new ResizeObserver(resizeCanvas);
      observer.observe(viewer);
    }
  }

  async function loadImageFile(file) {
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    setStatus("正在载入图片...");

    try {
      const source = await createImageSource(file);
      const width = source.width || source.naturalWidth;
      const height = source.height || source.naturalHeight;

      if (width > maxTextureSize || height > maxTextureSize) {
        closeImageSource(source);
        setStatus(`图片为 ${width}×${height}，超过当前浏览器 ${maxTextureSize}×${maxTextureSize} 的无压缩预览上限。`, true);
        return;
      }

      uploadTexture(source, `${file.name} · ${width}×${height} · 原图纹理`, true);
      closeImageSource(source);

      const ratio = width / Math.max(height, 1);
      if (Math.abs(ratio - 2) > 0.08) {
        setStatus(`${file.name} · ${width}×${height} · 已加载，画面比例不是常见 2:1`, true);
      }
    } catch (error) {
      setStatus("图片载入失败，请换一张图片再试。", true);
      console.error(error);
    }
  }

  async function createImageSource(file) {
    if ("createImageBitmap" in window) {
      try {
        return await createImageBitmap(file, {
          colorSpaceConversion: "default",
          imageOrientation: "none",
        });
      } catch {
        try {
          return await createImageBitmap(file);
        } catch {
          return loadImageElement(file);
        }
      }
    }

    return loadImageElement(file);
  }

  function loadImageElement(file) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(file);

      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };

      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Image decode failed"));
      };

      image.decoding = "async";
      image.src = url;
    });
  }

  function uploadTexture(source, label, isUserImage) {
    const width = source.width || source.naturalWidth;
    const height = source.height || source.naturalHeight;

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    state.textureWidth = width;
    state.textureHeight = height;
    state.imageLoaded = isUserImage;

    setStatus(label);
    emptyState.classList.toggle("is-hidden", isUserImage);
  }

  function closeImageSource(source) {
    if (typeof source.close === "function") source.close();
  }

  function createDemoPanorama() {
    const width = 2048;
    const height = 1024;
    const demo = document.createElement("canvas");
    const context = demo.getContext("2d");
    demo.width = width;
    demo.height = height;

    const sky = context.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, "#4fb9d1");
    sky.addColorStop(0.46, "#d8edf0");
    sky.addColorStop(0.5, "#ffd08a");
    sky.addColorStop(1, "#2c5d47");
    context.fillStyle = sky;
    context.fillRect(0, 0, width, height);

    context.fillStyle = "rgba(255, 255, 255, 0.22)";
    for (let x = 0; x <= width; x += width / 24) {
      context.fillRect(Math.round(x), 0, 2, height);
    }

    context.fillStyle = "rgba(0, 0, 0, 0.18)";
    for (let y = height / 8; y < height; y += height / 8) {
      context.fillRect(0, Math.round(y), width, 2);
    }

    context.fillStyle = "rgba(255, 255, 255, 0.72)";
    context.font = "700 96px system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    [
      ["S", 0],
      ["W", width * 0.25],
      ["N", width * 0.5],
      ["E", width * 0.75],
      ["S", width],
    ].forEach(([label, x]) => {
      context.fillText(label, x, height * 0.48);
    });

    context.fillStyle = "rgba(9, 10, 12, 0.34)";
    for (let i = 0; i < 9; i += 1) {
      const x = (i / 8) * width;
      const peak = height * (0.56 + Math.sin(i * 1.7) * 0.04);
      context.beginPath();
      context.moveTo(x - width * 0.22, height * 0.78);
      context.lineTo(x, peak);
      context.lineTo(x + width * 0.24, height * 0.78);
      context.closePath();
      context.fill();
    }

    return demo;
  }

  function render(now) {
    const elapsed = Math.min((now - lastTime) / 1000, 0.08);
    lastTime = now;

    if (!state.paused && !state.dragging) {
      state.yaw += degreesToRadians(state.speed) * elapsed;
    }

    state.yaw = normalizeRadians(state.yaw);

    resizeCanvas();
    gl.useProgram(program);
    gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
    gl.uniform2f(uniforms.texel, 1 / state.textureWidth, 1 / state.textureHeight);
    gl.uniform1f(uniforms.yaw, state.yaw);
    gl.uniform1f(uniforms.pitch, state.pitch);
    gl.uniform1f(uniforms.fov, state.fov);
    gl.uniform1f(uniforms.brightness, state.brightness);
    gl.uniform1f(uniforms.contrast, state.contrast);
    gl.uniform1f(uniforms.saturation, state.saturation);
    gl.uniform1f(uniforms.sharpness, state.sharpness);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    requestAnimationFrame(render);
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));

    if (canvas.width === width && canvas.height === height) return;

    canvas.width = width;
    canvas.height = height;
    gl.viewport(0, 0, width, height);
  }

  function createProgram(vertex, fragment) {
    const vertexShader = createShader(gl.VERTEX_SHADER, vertex);
    const fragmentShader = createShader(gl.FRAGMENT_SHADER, fragment);
    const nextProgram = gl.createProgram();

    gl.attachShader(nextProgram, vertexShader);
    gl.attachShader(nextProgram, fragmentShader);
    gl.linkProgram(nextProgram);

    if (!gl.getProgramParameter(nextProgram, gl.LINK_STATUS)) {
      const error = gl.getProgramInfoLog(nextProgram);
      gl.deleteProgram(nextProgram);
      throw new Error(error || "WebGL program link failed");
    }

    return nextProgram;
  }

  function createShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(error || "WebGL shader compile failed");
    }

    return shader;
  }

  function setStatus(message, isWarning = false) {
    imageStatus.textContent = message;
    imageStatus.classList.toggle("is-warning", isWarning);
  }

  function setPaused(paused) {
    state.paused = paused;
    playToggle.classList.toggle("is-paused", paused);
    playToggle.title = paused ? "播放" : "暂停";
    playToggle.setAttribute("aria-label", paused ? "开始自动旋转" : "暂停自动旋转");
  }

  function degreesToRadians(value) {
    return (value * Math.PI) / 180;
  }

  function normalizeRadians(value) {
    const turn = Math.PI * 2;
    return ((value % turn) + turn) % turn;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }
})();
