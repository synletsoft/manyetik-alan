const GAME_WIDTH = 1920;
const GAME_HEIGHT = 1080;
const FRAME_COUNT = 241;
const MID_FRAME = Math.floor((FRAME_COUNT - 1) / 2);
const COIL_FRAME_COUNT = 11;
const POWER_VALUES = [0, 5, 10, 15, 20, 25];
const TURN_VALUES = [20, 28, 36, 44, 52, 60, 68, 76, 84, 92, 100];
// The supplied animation is the motion model. Treat each frame as 0.1 m so
// the change in frame velocity can be shown as a meaningful acceleration.
const METERS_PER_ANIMATION_FRAME = 0.1;

let activeApp = null;
let magneticPreload = null;
let magneticPreloadReady = false;
let magneticLoaderRuntime = null;
let magneticCurrentLayout = "";
let magneticLoaderStartedAt = 0;
let magneticLoaderTransitioned = false;

if (typeof runOnStartup === "function")
{
	runOnStartup(runtime =>
		{
			magneticLoaderRuntime = runtime;
			magneticPreload = startMagneticPreload(runtime);
			magneticPreload.promise.then(result =>
			{
				magneticPreloadReady = true;
				if (result.failed > 0)
					console.warn(`[Manyetik Alan] ${result.failed} asset yüklenemedi.`);
			});
			runtime.addEventListener("tick", () => tickMagneticLoader(runtime));
			runtime.addEventListener("afteranylayoutstart", event =>
		{
			magneticCurrentLayout = event.layout.name;
			if (event.layout.name === "loader")
			{
				magneticLoaderStartedAt = performance.now();
				magneticLoaderTransitioned = false;
				setLoaderProgress(runtime, 0);
			}
			if (event.layout.name === "main")
			{
				createMagneticApp(runtime);
			}
			else
				removeMagneticApp();
		});
	});
}
else
{
	window.addEventListener("DOMContentLoaded", () => createMagneticApp(null), { once: true });
}

function createMagneticApp(runtime)
{
	removeMagneticApp();
	injectMagneticStyles();

	const state = {
		runtime,
		voltageIndex: 0,
		turnIndex: 0,
		mode: "voltage",
		direction: 1,
		magnetOrientation: 1,
		phase: "idle",
		results: [],
		sound: true,
		attentionActive: true,
		attentionRevealAt: 0,
		clickedTargets: { power: false, coil: false, magnet: false },
		backgroundFrame: MID_FRAME,
		backgroundAccumulator: 0,
		frameVelocity: 0,
		frameAcceleration: 0,
		lastTime: performance.now()
	};

	const host = document.createElement("div");
	host.id = "manyetik-alan-host";
	host.innerHTML = magneticMarkup();
	document.body.appendChild(host);

	state.host = host;
	state.stage = host.querySelector(".magnetic-stage");
	state.background = host.querySelector('[data-role="background"]');
	state.support = host.querySelector('[data-role="support"]');
	state.power = host.querySelector('[data-role="power"]');
	state.cable = host.querySelector('[data-role="cable"]');
	state.magnet = host.querySelector('[data-role="magnet"]');
	state.coil = host.querySelector('[data-role="coil"]');
	state.currentDirectionImage = host.querySelector('[data-role="current-direction"]');
	state.notebook = host.querySelector("#experiment-book");
	state.parameterInput = host.querySelector('[data-control="parameter"]');

	loadMagneticAssets(state);
	wireMagneticControls(state);
	updateScale(state);
	renderMagneticApp(state);

	window.addEventListener("resize", state.resizeHandler = () => updateScale(state), { passive: true });
	if (runtime)
	{
		state.tickHandler = () => tickMagneticApp(state, performance.now());
		runtime.addEventListener("tick", state.tickHandler);
	}
	else
	{
		state.raf = requestAnimationFrame(time => tickMagneticApp(state, time));
	}

	activeApp = state;
}

function startMagneticPreload(runtime)
{
	const paths = magneticPreloadPaths();
	const state = { total: paths.length, completed: 0, failed: 0, urls: new Map() };
	const concurrency = 8;
	let nextIndex = 0;

	magneticPreload = state;
	const worker = async () =>
	{
		while (nextIndex < paths.length)
		{
			const path = paths[nextIndex++];
			const url = await preloadMagneticImage(runtime, path);
			if (url)
				state.urls.set(path, url);
			else
				state.failed++;
			state.completed++;
		}
	};

	state.promise = Promise.all(Array.from({ length: concurrency }, worker)).then(() => state);
	return state;
}

function magneticPreloadPaths()
{
	const paths = [];
	const add = path => paths.push(path);
	for (let frame = 0; frame < FRAME_COUNT; frame++)
		add(backgroundPath(frame));
	for (const folder of ["magnet-1", "magnet-2"])
	{
		for (let frame = 0; frame < FRAME_COUNT; frame++)
		{
			const originalFrame = frame;
			const sequenceFrame = FRAME_COUNT - 1 - frame;
			add(`files/manyetik/${folder}/_${String(sequenceFrame).padStart(4, "0")}_img${String(originalFrame).padStart(4, "0")}.png`);
		}
	}
	for (const folder of ["power-1", "power-2"])
		for (let frame = 0; frame < POWER_VALUES.length; frame++)
			add(`files/manyetik/${folder}/img${String(frame).padStart(4, "0")}.png`);
	for (let frame = 0; frame < COIL_FRAME_COUNT; frame++)
		add(`files/manyetik/bobinsarımçıktı2/img${String(frame).padStart(4, "0")}.png`);
	[
		"akim1.png", "akim2.png", "bobindestekayak.png",
		"bobinsarımsayısıbt.png", "Gerilimbt.png", "İvmebt.png",
		"kablo1.png", "kablo2.png", "manyetikalanbt.png", "paylasbt.png", "sesbt-1.png",
		"sesbt.png", "tamekranbt.png", "yenilebt.png"
	].forEach(file => add(`files/manyetik/${file}`));
	return [...new Set(paths)];
}

async function preloadMagneticImage(runtime, path)
{
	const projectPath = path.startsWith("files/") ? path.slice("files/".length) : path;
	const candidates = [];
	if (runtime?.assets?.getProjectFileUrl)
	{
		try { candidates.push(await runtime.assets.getProjectFileUrl(projectPath)); }
		catch (_) {}
	}
	candidates.push(...directAssetCandidates(path));
	for (const url of [...new Set(candidates.filter(Boolean))])
	{
		if (await imageLoads(url))
			return url;
	}
	return "";
}

function imageLoads(url)
{
	return new Promise(resolve =>
	{
		const image = new Image();
		image.onload = () => resolve(true);
		image.onerror = () => resolve(false);
		image.src = url;
	});
}

function tickMagneticLoader(runtime)
{
	if (magneticCurrentLayout !== "loader")
		return;
	const preloadState = magneticPreload;
	const progress = preloadState?.total ? preloadState.completed / preloadState.total : 0;
	setLoaderProgress(runtime, progress);
	const minimumTimePassed = performance.now() - magneticLoaderStartedAt >= 900;
	if (magneticPreloadReady && minimumTimePassed && !magneticLoaderTransitioned)
	{
		magneticLoaderTransitioned = true;
		setLoaderProgress(runtime, 1);
		runtime.goToLayout("main");
	}
}

function setLoaderProgress(runtime, progress)
{
	const loaderFill = runtime?.objects?.loaderFill?.getFirstInstance?.();
	if (loaderFill)
		loaderFill.width = 600 * Math.max(0, Math.min(1, progress));
}

function removeMagneticApp()
{
	if (!activeApp)
	{
		document.getElementById("manyetik-alan-host")?.remove();
		return;
	}

	cancelAnimationFrame(activeApp.raf);
	window.removeEventListener("resize", activeApp.resizeHandler);
	if (activeApp.runtime && activeApp.tickHandler)
		activeApp.runtime.removeEventListener?.("tick", activeApp.tickHandler);
	activeApp.host.remove();
	activeApp = null;
}

function magneticMarkup()
{
	return `
		<div class="magnetic-stage" aria-label="Akım makarasının manyetik alanı">
			<img class="scene-layer" data-role="background" alt="">
			<img class="support-layer" data-role="support" alt="">
			<img class="power-layer" data-role="power" alt="">
			<img class="cable-layer" data-role="cable" alt="">
			<img class="coil-layer" data-role="coil" alt="Akım makarası">
			<img class="magnet-layer" data-role="magnet" alt="" loading="eager" decoding="async">
			<button class="scene-hit power-hit" type="button" data-action="select-power" aria-label="Güç kaynağı voltajını ayarla"></button>
			<button class="scene-hit coil-hit" type="button" data-action="select-coil" aria-label="Bobin sarım sayısını ayarla"></button>
			<button class="scene-hit magnet-hit" type="button" data-action="swap-magnet" aria-label="Mıknatıs yönünü değiştir"></button>
			<button class="current-direction-button" type="button" data-action="reverse-current" aria-label="Akım yönünü değiştir">
				<img data-role="current-direction" data-project-asset="files/manyetik/akim1.png" alt="Akım yönü">
				<span class="direction-tooltip" aria-hidden="true">Akımın Yönünü<br>Değiştir</span>
			</button>

			<div class="metric-card voltage-card" data-mode="voltage" role="button" tabindex="0" aria-label="Gerilim ayarı">
				<img data-project-asset="files/manyetik/Gerilimbt.png" alt="Gerilim">
				<strong data-metric="voltage">0 V</strong>
			</div>
			<div class="metric-card turns-card" data-mode="turns" role="button" tabindex="0" aria-label="Bobin sarım sayısı ayarı">
				<img data-project-asset="files/manyetik/bobinsarımsayısıbt.png" alt="Bobin sarım sayısı">
				<strong data-metric="turns">20</strong>
			</div>
			<div class="metric-card field-card">
				<img data-project-asset="files/manyetik/manyetikalanbt.png" alt="Manyetik alan">
				<strong data-metric="field">0 T</strong>
			</div>
			<div class="metric-card acceleration-card">
				<img data-project-asset="files/manyetik/İvmebt.png" alt="İvme">
				<strong data-metric="acceleration">0 m/s²</strong>
			</div>

			<nav class="top-tools" aria-label="Araçlar">
				<button class="image-button" type="button" data-action="reset-all" aria-label="Yenile"><img data-project-asset="files/manyetik/yenilebt.png" alt=""></button>
				<button class="image-button" type="button" data-action="sound" aria-label="Ses"><img data-project-asset="files/manyetik/sesbt.png" alt=""></button>
				<button class="image-button" type="button" data-action="share" aria-label="Paylaş"><img data-project-asset="files/manyetik/paylasbt.png" alt=""></button>
				<button class="image-button" type="button" data-action="fullscreen" aria-label="Tam ekran"><img data-project-asset="files/manyetik/tamekranbt.png" alt=""></button>
			</nav>

			<button class="book-toggle" data-action="notebook" type="button" aria-expanded="false" aria-controls="experiment-book">
				<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="16" height="18" rx="2"/><path d="M3 7h4M3 12h4M3 17h4M11 8h6M11 12h6M11 16h4"/></svg>
				Deney defteri <span data-role="result-count">0</span>
			</button>
			<section id="experiment-book" aria-label="Deney defteri" hidden>
				<header><strong>Deney defteri</strong>
					<button type="button" data-action="clear-results">Kayıtları sil</button>
					<button type="button" data-action="close-book" aria-label="Defteri kapat"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M5 19L19 5"/></svg></button>
				</header>
				<div class="record-scroll" tabindex="0">
					<table>
						<thead><tr><th>No</th><th>Gerilim<br>(V)</th><th>Sarım<br>sayısı</th><th>Alan<br>(T)</th><th>İvme<br>(m/s²)</th><th>Etki</th></tr></thead>
						<tbody data-role="results"></tbody>
					</table>
					<p data-role="empty-book">Deney tamamlandığında sonuçlar burada görünür.</p>
				</div>
			</section>

			<div class="panel-window">
				<div class="parameter-value" data-role="parameter-value">0 V</div>
				<label for="magnetic-parameter" data-role="parameter-label">Gerilim (V)</label>
				<input id="magnetic-parameter" class="parameter-range" data-control="parameter" type="range" min="0" max="25" step="5" value="0" aria-label="Gerilim">
				<div class="parameter-ticks" aria-hidden="true"></div>
				<button class="panel-hit start-hit" type="button" data-action="start" aria-label="Başlat">
					<svg class="play-symbol" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4L20 12L6 20Z" fill="currentColor"/></svg>
					<svg class="pause-symbol" aria-hidden="true" viewBox="0 0 24 24"><path d="M8 5V19M16 5V19" stroke-width="5"/></svg>
					<span class="btn-label">Başlat</span>
				</button>
				<button class="panel-hit reset-hit" type="button" data-action="reset" aria-label="Sıfırla">
					<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 4v6h6M3 10a9 9 0 1 1 1.5 7"/></svg>
					<span class="btn-label">Sıfırla</span>
				</button>
			</div>
		</div>
	`;
}

function loadMagneticAssets(state)
{
	state.host.querySelectorAll("[data-project-asset]").forEach((element, index) =>
	{
		setProjectAsset(state, element, element.dataset.projectAsset, `asset${index}`);
	});
	setProjectAsset(state, state.support, "files/manyetik/bobindestekayak.png", "supportAsset");
	setProjectAsset(state, state.background, backgroundPath(MID_FRAME), "backgroundAsset");
	setProjectAsset(state, state.power, powerPath(state), "powerAsset");
	setProjectAsset(state, state.cable, cablePath(state), "cableAsset");
	setProjectAsset(state, state.coil, coilPath(state), "coilAsset");
	setProjectAsset(state, state.magnet, magnetPath(state), "magnetAsset");
}

function wireMagneticControls(state)
{
	state.host.querySelectorAll("[data-mode]").forEach(button =>
	{
		button.addEventListener("click", () =>
		{
			if (state.phase !== "idle")
				return;
			state.mode = button.dataset.mode;
			state.clickedTargets[button.dataset.mode === "voltage" ? "power" : "coil"] = true;
			updateParameterInput(state);
			renderMagneticApp(state);
		});
		button.addEventListener("keydown", event =>
		{
			if (event.key === "Enter" || event.key === " ")
			{
				event.preventDefault();
				button.click();
			}
		});
	});

	state.parameterInput.addEventListener("input", () =>
	{
		if (state.phase !== "idle")
			return;
		if (state.mode === "voltage")
			state.voltageIndex = nearestIndex(POWER_VALUES, Number(state.parameterInput.value));
		else
			state.turnIndex = nearestIndex(TURN_VALUES, Number(state.parameterInput.value));
		renderMagneticApp(state);
	});

	state.host.querySelectorAll("[data-action]").forEach(button =>
	{
		button.addEventListener("click", () =>
		{
			const action = button.dataset.action;
			if (["select-power", "select-coil", "swap-magnet"].includes(action) && state.phase !== "idle")
				return;
			if (action === "select-power")
			{
				state.mode = "voltage";
				state.clickedTargets.power = true;
			}
			else if (action === "select-coil")
			{
				state.mode = "turns";
				state.clickedTargets.coil = true;
			}
			else if (action === "swap-magnet")
			{
				state.magnetOrientation *= -1;
				state.clickedTargets.magnet = true;
				recenterMagneticMotion(state);
			}
			else if (action === "reverse-current")
			{
				if (state.phase !== "idle")
					return;
				state.direction *= -1;
				state.clickedTargets.power = true;
				recenterMagneticMotion(state);
			}
			else if (action === "notebook" || action === "close-book")
				showNotebook(state, action === "notebook" && state.notebook.hidden);
			else if (action === "clear-results")
				clearNotebook(state);
			else if (action === "start")
			{
				if (!POWER_VALUES[state.voltageIndex])
					return;
				if (state.phase === "running")
					state.phase = "paused";
				else
				{
					if (state.phase === "idle" && state.backgroundFrame !== MID_FRAME)
						recenterMagneticMotion(state);
					state.phase = "running";
					state.attentionActive = false;
					state.lastTime = performance.now();
				}
			}
			else if (action === "reset" || action === "reset-all")
			{
				resetMagneticApp(state);
				if (action === "reset-all")
				{
					clearNotebook(state);
					showNotebook(state, false);
				}
			}
			else if (action === "reverse")
				state.direction *= -1;
			else if (action === "sound")
			{
				state.sound = !state.sound;
				if (state.sound)
					playSoftClick();
			}
			else if (action === "share")
				shareMagneticSimulation();
			else if (action === "fullscreen")
				toggleMagneticFullscreen();
			renderMagneticApp(state);
		});
	});
}

function showNotebook(state, open)
{
	state.notebook.hidden = !open;
	state.host.querySelector('[data-action="notebook"]').setAttribute("aria-expanded", String(open));
}

function clearNotebook(state)
{
	state.results.length = 0;
	state.host.querySelector('[data-role="results"]').replaceChildren();
	state.host.querySelector('[data-role="empty-book"]').hidden = false;
	state.host.querySelector('[data-role="result-count"]').textContent = "0";
}

function recordExperiment(state)
{
	// Capture the readings before returning the live instruments to zero.
	const row = [
		state.results.length + 1,
		POWER_VALUES[state.voltageIndex],
		TURN_VALUES[state.turnIndex],
		formatNumber(0.00125 * fieldStrengthRatio(state), 5),
		formatNumber(state.frameAcceleration * METERS_PER_ANIMATION_FRAME, 2),
		facingPoles(state) === "same" ? "İtme" : "Çekme"
	];
	state.results.push(row);
	const tr = document.createElement("tr");
	for (const value of row)
	{
		const cell = document.createElement("td");
		cell.textContent = String(value);
		tr.appendChild(cell);
	}
	state.host.querySelector('[data-role="results"]').prepend(tr);
	state.host.querySelector('[data-role="empty-book"]').hidden = true;
	state.host.querySelector('[data-role="result-count"]').textContent = String(state.results.length);
	showNotebook(state, true);
	state.notebook.querySelector(".record-scroll").scrollTop = 0;
}

function updateParameterInput(state)
{
	const voltageMode = state.mode === "voltage";
	state.parameterInput.min = voltageMode ? "0" : "20";
	state.parameterInput.max = voltageMode ? "25" : "100";
	state.parameterInput.step = voltageMode ? "5" : "8";
	state.parameterInput.value = String(voltageMode ? POWER_VALUES[state.voltageIndex] : TURN_VALUES[state.turnIndex]);
	state.parameterInput.setAttribute("aria-label", voltageMode ? "Gerilim" : "Bobin sarım sayısı");
	state.parameterInput.disabled = state.phase !== "idle";
	const values = voltageMode ? POWER_VALUES : TURN_VALUES;
	const idx = voltageMode ? state.voltageIndex : state.turnIndex;
	state.parameterInput.style.setProperty("--fill", (100 * idx / (values.length - 1)) + "%");
	if (state.displayMode !== state.mode)
	{
		state.displayMode = state.mode;
		state.host.querySelector('[data-role="parameter-label"]').textContent = voltageMode ? "Gerilim (V)" : "Bobin sarım sayısı";
		const ticks = state.host.querySelector(".parameter-ticks");
		ticks.replaceChildren();
		values.forEach((value, index) =>
		{
			const tick = document.createElement("span");
			tick.style.left = (100 * index / (values.length - 1)) + "%";
			tick.textContent = String(value);
			ticks.appendChild(tick);
		});
	}
}

function resetMagneticApp(state)
{
	state.voltageIndex = 0;
	state.turnIndex = 0;
	state.mode = "voltage";
	state.direction = 1;
	state.magnetOrientation = 1;
	state.phase = "idle";
	state.attentionActive = true;
	state.clickedTargets = { power: false, coil: false, magnet: false };
	state.attentionRevealAt = 0;
	recenterMagneticMotion(state);
	updateParameterInput(state);
}

function recenterMagneticMotion(state)
{
	state.backgroundFrame = MID_FRAME;
	state.backgroundAccumulator = 0;
	state.frameVelocity = 0;
	state.frameAcceleration = 0;
}

function tickMagneticApp(state, time)
{
	const dt = Math.min(0.1, Math.max(0, (time - state.lastTime) / 1000));
	state.lastTime = time;
	if (!state.attentionActive && state.attentionRevealAt > 0 && time >= state.attentionRevealAt)
	{
		state.attentionActive = true;
		state.attentionRevealAt = 0;
	}
	const targetFrame = magneticTargetFrame(state);
	const distanceToTarget = targetFrame - state.backgroundFrame;
	if (state.phase === "running" && POWER_VALUES[state.voltageIndex] > 0 && distanceToTarget !== 0)
	{
		// The magnetic field supplies a constant acceleration for this run.
		// Integrating it keeps the supplied background/magnet frames in sync
		// while making the motion visibly accelerate instead of plateauing.
		state.frameAcceleration = movementFrameAcceleration(state);
		state.frameVelocity += state.frameAcceleration * dt;
		state.backgroundAccumulator += dt * state.frameVelocity;
		if (state.backgroundAccumulator >= 1)
		{
			const advance = Math.floor(state.backgroundAccumulator);
			state.backgroundAccumulator -= advance;
			state.backgroundFrame += Math.sign(distanceToTarget) * advance;
			if ((distanceToTarget > 0 && state.backgroundFrame >= targetFrame) || (distanceToTarget < 0 && state.backgroundFrame <= targetFrame))
			{
				state.backgroundFrame = targetFrame;
				recordExperiment(state);
				state.phase = "idle";
				state.attentionActive = false;
				state.attentionRevealAt = time + 1000;
				state.frameAcceleration = 0;
			}
		}
	}
	else if (state.phase !== "paused")
		state.frameAcceleration = 0;
	renderMagneticApp(state);
	if (!state.runtime)
		state.raf = requestAnimationFrame(nextTime => tickMagneticApp(state, nextTime));
}

function renderMagneticApp(state)
{
	const voltage = POWER_VALUES[state.voltageIndex];
	const turns = TURN_VALUES[state.turnIndex];
	const active = state.phase !== "idle" && voltage > 0;
	const field = active ? 0.00125 * fieldStrengthRatio(state) : 0;
	const voltageMetric = state.host.querySelector('[data-metric="voltage"]');
	const turnsMetric = state.host.querySelector('[data-metric="turns"]');
	const fieldMetric = state.host.querySelector('[data-metric="field"]');
	const accelerationMetric = state.host.querySelector('[data-metric="acceleration"]');
	const soundButtonImage = state.host.querySelector('[data-action="sound"] img');
	const acceleration = active ? state.frameAcceleration * METERS_PER_ANIMATION_FRAME : 0;
	voltageMetric.textContent = `${voltage} V`;
	turnsMetric.textContent = String(turns);
	fieldMetric.textContent = active ? `${formatNumber(field, 5)} T` : "0 T";
	accelerationMetric.textContent = acceleration > 0.005 ? `${formatNumber(acceleration, 2)} m/s²` : "0 m/s²";
	state.host.querySelector('[data-role="parameter-value"]').textContent = state.mode === "voltage" ? `${voltage} V` : String(turns);
	const soundPath = state.sound ? "files/manyetik/sesbt.png" : "files/manyetik/sesbt-1.png";
	soundButtonImage.dataset.projectAsset = soundPath;
	soundButtonImage.closest('[data-action="sound"]').setAttribute("aria-label", state.sound ? "Sesi kapat" : "Sesi aç");
	soundButtonImage.closest('[data-action="sound"]').setAttribute("aria-pressed", String(state.sound));

	setProjectAsset(state, state.background, backgroundPath(state.backgroundFrame), "backgroundAsset");
	setProjectAsset(state, state.power, powerPath(state), "powerAsset");
	setProjectAsset(state, state.cable, cablePath(state), "cableAsset");
	setProjectAsset(state, state.magnet, magnetPath(state), "magnetAsset");
	setProjectAsset(state, state.coil, coilPath(state), "coilAsset");
	setProjectAsset(state, soundButtonImage, soundPath, "soundAsset");
	setProjectAsset(state, state.currentDirectionImage, currentDirectionPath(state), "currentDirectionAsset");
	state.power.classList.toggle("choice-pulse", state.attentionActive && !state.clickedTargets.power);
	state.coil.classList.toggle("choice-pulse", state.attentionActive && !state.clickedTargets.coil);
	state.magnet.classList.toggle("choice-pulse", state.attentionActive && !state.clickedTargets.magnet);
	state.host.querySelectorAll(".scene-hit").forEach(hit =>
	{
		hit.disabled = state.phase !== "idle";
		hit.setAttribute("aria-disabled", String(state.phase !== "idle"));
	});
	const currentDirectionButton = state.host.querySelector('[data-action="reverse-current"]');
	currentDirectionButton.disabled = state.phase !== "idle";
	currentDirectionButton.setAttribute("aria-disabled", String(state.phase !== "idle"));
	state.host.querySelectorAll("[data-mode]").forEach(button =>
	{
		button.classList.toggle("is-locked", state.phase !== "idle");
		button.setAttribute("aria-disabled", String(state.phase !== "idle"));
	});
	const startButton = state.host.querySelector('[data-action="start"]');
	const isRunning = state.phase === "running";
	const isPaused = state.phase === "paused";
	startButton.classList.toggle("is-running", isRunning);
	startButton.classList.toggle("is-paused", isPaused);
	startButton.querySelector(".btn-label").textContent = isRunning ? "Duraklat" : isPaused ? "Devam Et" : "Başlat";
	startButton.disabled = voltage === 0;
	startButton.title = voltage === 0 ? "Başlamak için gerilimi artırın" : "";
	startButton.setAttribute("aria-label", isRunning ? "Duraklat" : isPaused ? "Devam Et" : "Başlat");
	updateParameterInput(state);
}

function fieldStrengthRatio(state)
{
	const voltage = POWER_VALUES[state.voltageIndex];
	const turns = TURN_VALUES[state.turnIndex];
	return Math.min(1, (voltage / 25) * (turns / 100));
}

function movementFrameAcceleration(state)
{
	return 6 + fieldStrengthRatio(state) * 42;
}

function magneticTargetFrame(state)
{
	return facingPoles(state) === "same" ? 0 : FRAME_COUNT - 1;
}

function facingPoles(state)
{
	const coilPole = state.direction === 1 ? "N" : "S";
	const magnetPole = state.magnetOrientation === 1 ? "S" : "N";
	return coilPole === magnetPole ? "same" : "opposite";
}

function nearestIndex(values, value)
{
	let best = 0;
	let distance = Infinity;
	values.forEach((candidate, index) =>
	{
		const nextDistance = Math.abs(candidate - value);
		if (nextDistance < distance)
		{
			distance = nextDistance;
			best = index;
		}
	});
	return best;
}

function backgroundPath(frame)
{
	return `files/manyetik/genelcrop/img${String(frame).padStart(4, "0")}.jpg`;
}

function powerPath(state)
{
	const folder = state.direction === 1 ? "power-2" : "power-1";
	const index = state.voltageIndex;
	return `files/manyetik/${folder}/img${String(index).padStart(4, "0")}.png`;
}

function cablePath(state)
{
	return `files/manyetik/kablo${state.direction === 1 ? "2" : "1"}.png`;
}

function currentDirectionPath(state)
{
	return `files/manyetik/akim${state.direction === 1 ? "1" : "2"}.png`;
}

function coilPath(state)
{
	const frame = Math.min(COIL_FRAME_COUNT - 1, state.turnIndex);
	return `files/manyetik/bobinsarımçıktı2/img${String(frame).padStart(4, "0")}.png`;
}

function magnetPath(state)
{
	const folder = state.magnetOrientation === 1 ? "magnet-2" : "magnet-1";
	const sequenceFrame = FRAME_COUNT - 1 - state.backgroundFrame;
	const originalFrame = FRAME_COUNT - 1 - sequenceFrame;
	return `files/manyetik/${folder}/_${String(sequenceFrame).padStart(4, "0")}_img${String(originalFrame).padStart(4, "0")}.png`;
}

function updateScale(state)
{
	const scale = Math.min(window.innerWidth / GAME_WIDTH, window.innerHeight / GAME_HEIGHT);
	state.stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
}

function setProjectAsset(state, element, path, stateKey)
{
	if (!element || state[stateKey] === path)
		return;
	state[stateKey] = path;
	const cachedUrl = magneticPreload?.urls?.get(path);
	const candidates = [...new Set([cachedUrl, ...directAssetCandidates(path)].filter(Boolean))];
	// The preloader resolves the Construct project URL before the main scene
	// starts. The direct candidates remain as a fallback for standalone preview.
	let candidateIndex = 0;
	const loadNext = () =>
	{
		if (candidateIndex < candidates.length)
			element.src = candidates[candidateIndex++];
	};
	element.onerror = () =>
	{
		loadNext();
	};
	loadNext();
	const projectPath = path.startsWith("files/") ? path.slice("files/".length) : path;
	const urlPromise = state.runtime?.assets?.getProjectFileUrl
		? state.runtime.assets.getProjectFileUrl(projectPath)
		: Promise.resolve(cachedUrl || candidates[0]);
	urlPromise.then(url =>
	{
		if (state[stateKey] === path)
			element.src = url;
	}).catch(() =>
	{
		if (state[stateKey] === path && !element.src)
			element.src = candidates[0];
	});
}

function asset(path)
{
	return directAssetCandidates(path)[0];
}

function directAssetCandidates(path)
{
	const projectPath = path.startsWith("files/") ? path.slice("files/".length) : path;
	return [
		new URL(`../${projectPath}`, import.meta.url).href,
		new URL(`../${path}`, import.meta.url).href
	];
}

function formatNumber(value, digits)
{
	return Number(value.toFixed(digits)).toFixed(digits).replace(".", ",");
}

async function shareMagneticSimulation()
{
	const text = "Akım Makarasının Manyetik Alanı - 11. Sınıf Fizik";
	if (navigator.share)
		await navigator.share({ title: text, text }).catch(() => {});
	else
		navigator.clipboard?.writeText(location.href).catch(() => {});
}

function toggleMagneticFullscreen()
{
	if (document.fullscreenElement)
		document.exitFullscreen?.();
	else
		document.documentElement.requestFullscreen?.();
}

function playSoftClick()
{
	try
	{
		const AudioContextClass = window.AudioContext || window.webkitAudioContext;
		const audio = new AudioContextClass();
		const oscillator = audio.createOscillator();
		const gain = audio.createGain();
		oscillator.frequency.value = 520;
		gain.gain.setValueAtTime(0.035, audio.currentTime);
		gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.07);
		oscillator.connect(gain).connect(audio.destination);
		oscillator.start();
		oscillator.stop(audio.currentTime + 0.07);
	}
	catch (_) {}
}

function injectMagneticStyles()
{
	if (document.getElementById("manyetik-alan-style"))
		return;

	const style = document.createElement("style");
	style.id = "manyetik-alan-style";
	style.textContent = `
		html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #000; font-family: Arial, Helvetica, sans-serif; }
		#manyetik-alan-host { position: fixed; inset: 0; z-index: 9999; overflow: hidden; user-select: none; background: #000; }
		.magnetic-stage { position: absolute; left: 50%; top: 50%; width: ${GAME_WIDTH}px; height: ${GAME_HEIGHT}px; transform-origin: center center; overflow: hidden; background: #9aafc2; }
		.scene-layer { position: absolute; inset: 0; z-index: 0; width: ${GAME_WIDTH}px; height: ${GAME_HEIGHT}px; object-fit: cover; }
		.support-layer { position: absolute; left: 333px; top: 171px; z-index: 3; width: 684px; height: 753px; }
		.power-layer { position: absolute; inset: 0; transform: translateY(7px); z-index: 1; width: ${GAME_WIDTH}px; height: ${GAME_HEIGHT}px; pointer-events: none; }
		.cable-layer { position: absolute; left: 315px; top: 625px; z-index: 2; transform-origin: 0 0; transform: skewY(-1.65deg); width: 662px; height: 269px; pointer-events: none; }
		.coil-layer { position: absolute; inset: 0; z-index: 4; width: ${GAME_WIDTH}px; height: ${GAME_HEIGHT}px; transform: translateY(1px); pointer-events: none; }
		.magnet-layer { position: absolute; left: 984px; top: 564px; z-index: 5; display: block; width: 765px; height: 93px; object-fit: fill; opacity: 1; visibility: visible; pointer-events: none; }
		.scene-hit { position: absolute; z-index: 6; display: block; padding: 0; border: 0; background: transparent; cursor: pointer; }
		.power-hit { left: 0; top: 577px; width: 405px; height: 375px; }
		.coil-hit { left: 345px; top: 523px; width: 670px; height: 150px; }
		.magnet-hit { left: 1300px; top: 475px; width: 480px; height: 220px; }
		.scene-hit:focus-visible { outline: 3px solid #fff; outline-offset: -3px; }
		.current-direction-button { position: absolute; left: 18px; top: calc(50% - 62.5px); z-index: 7; width: 125px; height: 125px; padding: 0; border: 0; background: transparent; cursor: pointer; }
		.current-direction-button img { display: block; width: 125px; height: 125px; object-fit: contain; }
		.direction-tooltip { position: absolute; left: 136px; top: 50%; display: block; width: 188px; padding: 10px 12px; border-radius: 10px; background: rgba(38, 48, 58, .94); color: #fff; box-shadow: 0 4px 10px rgba(0, 0, 0, .25); font-family: Arial, Helvetica, sans-serif; font-size: 18px; font-weight: 700; line-height: 1.12; text-align: center; white-space: nowrap; opacity: 0; pointer-events: none; transform: translateY(-50%) translateX(-6px); transition: opacity .16s ease, transform .16s ease; }
		.current-direction-button:hover .direction-tooltip, .current-direction-button:focus-visible .direction-tooltip { opacity: 1; transform: translateY(-50%) translateX(0); }
		.current-direction-button:disabled { cursor: default; opacity: .62; }
		.current-direction-button:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
		.choice-pulse { animation: selection-pulse 1.15s ease-in-out infinite; }
		@keyframes selection-pulse {
			0%, 100% { filter: drop-shadow(0 0 1.3px #fff) drop-shadow(0 0 5.2px rgba(255, 255, 255, .78)); }
			50% { filter: drop-shadow(0 0 2.6px #fff) drop-shadow(0 0 13px #fff) drop-shadow(0 0 21px rgba(255, 255, 255, .65)); }
		}
		.metric-card { position: absolute; z-index: 8; height: 100px; cursor: pointer; }
		.metric-card.is-locked { cursor: default; }
		.metric-card img { display: block; width: 100%; height: 100%; }
		.metric-card strong { position: absolute; left: 0; right: 0; top: 48px; color: #303236; text-align: center; font-size: 29px; line-height: 1; font-weight: 900; white-space: nowrap; }
		.voltage-card { left: 434px; top: 28px; width: 196px; }
		.turns-card { left: 630px; top: 28px; width: 196px; }
		.field-card { left: 826px; top: 28px; width: 221px; cursor: default; }
		.field-card strong { font-size: 28px; }
		.acceleration-card { left: 1047px; top: 28px; width: 196px; cursor: default; }
		.acceleration-card strong { font-size: 27px; }
		.metric-card:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
		.top-tools { position: absolute; left: 1534px; top: 21px; z-index: 9; display: flex; gap: 10px; }
		.image-button { width: 84px; height: 84px; padding: 0; border: 0; background: transparent; cursor: pointer; }
		.image-button img { display: block; width: 84px; height: 84px; }
		.image-button:hover, .image-button:focus-visible { transform: translateY(-2px); filter: brightness(1.05); }
		.image-button:focus-visible { outline: 3px solid #fff; outline-offset: 3px; border-radius: 50%; }
		.magnetic-stage svg { display:block; width:32px; height:32px; stroke:currentColor; fill:none; stroke-width:2.2; stroke-linecap:round; stroke-linejoin:round; }
		.magnetic-stage button { font-family:Arial, Helvetica, sans-serif; }
		.book-toggle, #experiment-book { position:absolute; z-index:9; border:1px solid #ffffffa6; background:linear-gradient(#fbfcfe,#e4e9ef); color:#28394a; box-shadow:0 4px 12px #15294155; }
		.book-toggle { left:1265px; top:42px; display:flex; align-items:center; justify-content:center; gap:9px; width:238px; height:70px; border-radius:16px; font-size:21px; font-weight:700; cursor:pointer; }
		.book-toggle[aria-expanded=true] { background:#e0f2ff; }
		.book-toggle span { display:grid; place-items:center; background:#2a658e; color:#fff; font-size:19px; border-radius:18px; min-width:32px; height:32px; }
		#experiment-book { right:56px; top:140px; width:730px; overflow:hidden; border-radius:18px; background:#f8fafc; }
		#experiment-book header { display:flex; align-items:center; height:64px; gap:16px; padding:0 18px 0 24px; background:#354d65; color:white; }
		#experiment-book header strong { font-size:26px; margin-right:auto; }
		#experiment-book button { color:white; padding:6px 10px; border:0; border-radius:8px; font-size:20px; font-weight:600; background:transparent; cursor:pointer; }
		#experiment-book button:hover { background:#ffffff2a; }
		.record-scroll { max-height:296px; overflow:auto; overscroll-behavior:contain; }
		.record-scroll table { width:100%; border-collapse:separate; border-spacing:0; text-align:center; font-size:22px; font-variant-numeric:tabular-nums; }
		.record-scroll th { position:sticky; top:0; padding:9px 6px; background:#dee8f2; font-size:19px; line-height:1.1; }
		.record-scroll td { height:45px; padding:0 6px; border-bottom:1px solid #d7e0e9; }
		.record-scroll tbody tr:first-child { background:#e3f4ea; font-weight:bold; }
		.record-scroll p { font-size:21px; text-align:center; }
		.panel-window { position:absolute; left:510px; top:921px; z-index:10; width:900px; height:159px; border-radius:26px 26px 0 0; background:linear-gradient(#fff,#e4e8ed); box-shadow:0 0 16px #141c2866; color:#26384a; }
		.panel-window label { position:absolute; left:164px; top:13px; width:485px; font-size:27px; font-weight:700; text-align:center; }
		.parameter-value { position:absolute; left:24px; top:44px; width:119px; height:70px; display:grid; place-items:center; border-radius:11px; background:#d7edff; border:1px solid #b8d9ef; font-size:34px; font-weight:800; }
		.parameter-range { --fill:0%; position:absolute; left:168px; top:48px; z-index:2; width:478px; height:62px; margin:0; padding:0; appearance:none; -webkit-appearance:none; background:transparent; cursor:pointer; touch-action:none; }
		.parameter-range:disabled { cursor:default; }
		.parameter-range::-webkit-slider-runnable-track { height:15px; border-radius:12px; background:linear-gradient(to right,#2276ad var(--fill),#c7d2de var(--fill)); box-shadow:inset 0 2px 4px #30465c35; }
		.parameter-range::-moz-range-track { height:15px; border-radius:12px; background:#c7d2de; }
		.parameter-range::-moz-range-progress { height:15px; border-radius:12px; background:#2276ad; }
		.parameter-range::-webkit-slider-thumb { width:44px; height:44px; margin-top:-14.5px; border:4px solid #fff; border-radius:50%; background:#2276ad; box-shadow:0 2px 6px #1b365866; appearance:none; -webkit-appearance:none; }
		.parameter-range::-moz-range-thumb { box-sizing:border-box; width:44px; height:44px; border:4px solid #fff; border-radius:50%; background:#2276ad; box-shadow:0 2px 6px #1b365866; }
		.parameter-ticks { position:absolute; top:115px; left:190px; width:434px; height:30px; color:#42566b; font-size:19px; font-weight:700; pointer-events:none; }
		.parameter-ticks span { position:absolute; transform:translateX(-50%); }
		.parameter-ticks span::before { content:""; display:block; margin:0 auto 3px; width:2px; height:6px; background:#879bae; }
		.panel-hit { position:absolute; left:673px; width:204px; height:59px; display:flex; align-items:center; justify-content:center; gap:12px; border:0; border-radius:13px; padding:0; color:#fff; cursor:pointer; font-size:23px; font-weight:700; box-shadow:0 3px 5px #20344844; }
		.start-hit { top:15px; background:linear-gradient(#149764,#09734b); }
		.start-hit:disabled { background:#617d75; cursor:default; }
		.start-hit.is-running { background:linear-gradient(#d05149,#b02d2d); }
		.start-hit.is-paused { background:linear-gradient(#b7751b,#945916); }
		.start-hit:not(.is-running) .pause-symbol, .start-hit.is-running .play-symbol { display:none; }
		.reset-hit { top:85px; background:linear-gradient(#566b86,#374c67); }
		.panel-hit:enabled:hover { filter:brightness(1.08); }
		.panel-hit:enabled:active { transform:translateY(1px); }
		.panel-hit:focus-visible, .book-toggle:focus-visible, #experiment-book button:focus-visible { outline:3px solid #2584c6; outline-offset:3px; }
	`;
	document.head.appendChild(style);
}
