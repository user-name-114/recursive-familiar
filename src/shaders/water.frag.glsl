// water.frag.glsl —— 水面着色（SPEC §2.6 / §2.8）
// 覆盖 Reflector 的 shader：扰动法线（程序化噪声 DataTexture）+ Fresnel（掠射角更镜面）
// + 把 (1−F) 混合到池底颜色 + 滚动 caustics。真折射不做。
//
// 同一段 shader 服务两种水面：
//   uMirrorOn = 1 → 全场唯一的 Reflector 实例，采样镜像相机渲出来的 tDiffuse；
//   uMirrorOn = 0 → 其余所有水面（以及关掉镜像的档位），反射退化为程序化渐变。
// 雾在这里手算（与 FogExp2 同式），不依赖 three 的 fog chunk —— 两个材质共用同一段代码。

uniform vec3 color;
uniform sampler2D tDiffuse;
uniform sampler2D tNoise;

uniform float uTime;
uniform float uMirrorOn;
uniform float uTileScale;
uniform float uTilesPerUnit;
uniform float uGrout;
uniform float uRipple;
uniform float uCaustics;
uniform float uCausticsPeriod;
uniform float uDepth;
uniform float uDeepRange;
uniform float uDeepMix;
uniform float uFogDensity;
uniform float uDayGain;
uniform float uLampGain;
uniform float uLightDay;
uniform float uLightLamp;
uniform float uReflGain;
uniform float uReflTint;
uniform float uEnvRef;

uniform vec3 uPoolColor;
uniform vec3 uGroutColor;
uniform vec3 uDeepColor;
uniform vec3 uFogColor;
uniform vec3 uCeilColor;

// S11：手电。uTorchGain = 0 时整段关掉（手电没开 / 降级档），uniform 由 lightRig 每帧写。
uniform vec3 uTorchPos;
uniform vec3 uTorchDir;
uniform vec3 uTorchColor;
uniform float uTorchGain;
uniform float uTorchCos;
uniform float uTorchCosInner;
uniform float uLampPeriod;
uniform float uLampY;
uniform float uLampSpec;
uniform float uLampGloss;

varying vec4 vUv;
varying vec3 vWorld;
varying float vViewZ;
varying float vDepth;

#include <common>
#include <logdepthbuf_pars_fragment>

// {{CAUSTICS}}

void main() {
	#include <logdepthbuf_fragment>

	vec3 V = normalize( cameraPosition - vWorld );
	vec2 p = vWorld.xz;

	// ── 法线扰动：两层反向滚动的程序化噪声 ──
	vec2 n1 = texture2D( tNoise, p * 0.11 + vec2( uTime * 0.013, uTime * 0.007 ) ).xy * 2.0 - 1.0;
	vec2 n2 = texture2D( tNoise, p * 0.27 - vec2( uTime * 0.011, - uTime * 0.017 ) ).xy * 2.0 - 1.0;
	vec2 slope = ( n1 + n2 ) * uRipple;
	vec3 N = normalize( vec3( slope.x, 1.0, slope.y ) );

	// ── Fresnel：俯视看到池底，掠射角变成镜子 ──
	float cosTheta = clamp( dot( N, V ), 0.0, 1.0 );
	float F = 0.02 + 0.98 * pow( 1.0 - cosTheta, 5.0 );

	float light = uLightDay * uDayGain + uLightLamp * uLampGain;

	// ── 反射：镜像纹理（唯一实例）或程序化渐变（其余水面 / 降级档）──
	vec3 refl;
	if ( uMirrorOn > 0.5 ) {
		vec4 uvp = vUv;
		uvp.xy += slope * uvp.w * 0.5;
		refl = texture2DProj( tDiffuse, uvp ).rgb;
	} else {
		vec3 R = reflect( - V, N );
		refl = mix( uFogColor, uCeilColor, smoothstep( 0.05, 0.75, clamp( R.y, 0.0, 1.0 ) ) );
		refl *= clamp( light / uEnvRef, 0.05, 1.2 );
	}
	refl *= uReflGain * mix( vec3( 1.0 ), color * 2.0, uReflTint );

	// ── 池底：瓷砖格 + 焦散 + 水深压暗（真折射不做）──
	// 与墙面瓷砖同一模数：一个砖单元 = tilesPerUnit 块 0.2 m 的砖
	vec2 tuv = p * uTileScale * uTilesPerUnit;
	vec2 cell = fract( tuv );
	float edge = min( min( cell.x, 1.0 - cell.x ), min( cell.y, 1.0 - cell.y ) );
	// 程序化图案没有 mipmap：按像素覆盖的砖数把砖缝与焦散淡出，否则掠射角会闪成噪点
	float detail = 1.0 - smoothstep( 0.12, 0.5, max( fwidth( tuv.x ), fwidth( tuv.y ) ) );
	float grout = ( 1.0 - smoothstep( uGrout * 0.5, uGrout, edge ) ) * detail;
	vec3 bottom = mix( uPoolColor, uGroutColor, grout * 0.7 );
	// 焦散：两层不同尺度 + 不同朝向的图案叠加，再按噪声做一次域扭曲（domain warp）。
	// 单层图案按 uCausticsPeriod 平铺，远处一眼就是一格一格的重复（S14 反馈图4）；
	// 第二层用 0.63 倍的周期再旋转 0.9 rad；两层再各自被同一张大尺度噪声推开，
	// 周期格点被打散，拼不出可见的重复单元。
	vec2 warp = ( texture2D( tNoise, p * 0.017 + vec2( 0.13, 0.41 ) ).xy * 2.0 - 1.0 ) * 0.5;
	vec2 cu1 = ( p + warp * uCausticsPeriod * 1.7 ) / uCausticsPeriod;
	vec2 cu2 = mat2( 0.6216, -0.7833, 0.7833, 0.6216 ) * ( p + warp * uCausticsPeriod * 1.3 )
		/ ( uCausticsPeriod * 0.63 ) + vec2( 0.37, -0.21 );
	float cdetail1 = 1.0 - smoothstep( 0.08, 0.35, max( fwidth( cu1.x ), fwidth( cu1.y ) ) );
	float cdetail2 = 1.0 - smoothstep( 0.08, 0.35, max( fwidth( cu2.x ), fwidth( cu2.y ) ) );
	// 焦散按“围绕 1 的调制”加：亮线提亮、暗处压暗，平均亮度不变（直接加会把整片池底抬亮）
	float ca1 = min( caustics( cu1, uTime * 0.6 ), 1.6 );
	float ca2 = min( caustics( cu2, uTime * 0.37 + 0.71 ), 1.6 );
	// 取两层的较大值：叠加能破掉单一周期的重复感，又不像加权平均那样把焦散对比压平
	// （S5 的 mirrorHasStructure 要靠水面起伏做判据，压平了倒影就看不出结构）。
	float cz = max( ca1, ca2 );
	bottom *= 1.0 + ( cz - 0.85 ) * uCaustics * ( 0.62 * cdetail1 + 0.38 * cdetail2 );
	bottom = mix( bottom, uDeepColor, clamp( vDepth / uDeepRange, 0.0, 1.0 ) * uDeepMix );
	// 池底自身的漫反射率：手电光斑要按它着色，不能乘到 bottom 上（夜里 bottom 已经是 0）
	vec3 albedo = bottom;
	bottom *= light;

	// ── 手电（S11）：光锥打在水面上 ──
	// 水面把池底挡住了，而池底是真实被 SpotLight 照亮的 tile 几何，所以手电的"落在水里的光斑"
	// 必须在水的 shader 里重算一遍：一个透过水体的漫反射光斑 + 一个 Blinn-Phong 湿地面高光。
	float torchSpec = 0.0;
	if ( uTorchGain > 0.0 ) {
		vec3 Lt = uTorchPos - vWorld;
		float d2 = dot( Lt, Lt );
		float dist = sqrt( d2 );
		vec3 LtN = Lt / max( dist, 1e-4 );
		// 光锥遮罩：外沿 → 内沿 smoothstep，penumbra 控制软硬
		float coneMask = smoothstep( uTorchCos, uTorchCosInner, dot( - LtN, uTorchDir ) );
		// 距离衰减（SpotLight decay 2 的近似）：手电离水面 0.5~20 m
		float atten = 1.0 / ( 1.0 + d2 * 0.05 );
		float torch = coneMask * atten * uTorchGain * 2.2;
		// 池底：水越深越暗（真折射不做，只压一点透过率）
		float absorb = exp( - max( vDepth, 0.0 ) * 0.35 );
		bottom += albedo * uTorchColor * torch * absorb * 1.2;
		// 水面高光：指数很高才是湿亮的点光，掠射角稍弱（F 大的地方是镜子，高光会被反射盖掉）
		vec3 Ht = normalize( LtN + V );
		float spec = pow( max( dot( N, Ht ), 0.0 ), 240.0 );
		torchSpec = spec * torch * 2.5 * ( 1.0 - F * 0.6 );
	}

	// ── 天花板灯阵高光（S17）──
	// 灯是 16 m 网格的规则阵列，取最近 2×2 盏算 Blinn-Phong。
	// 没有这一项时，只有相机贴近水面（F≈1 的掠射区）才看得见"反光"，
	// 站在池边平视几乎没有 —— 反馈图5。
	vec3 lampSpec = vec3( 0.0 );
	if ( uLampSpec > 0.0 ) {
		vec2 cellL = floor( p / uLampPeriod );
		for ( int ix = 0; ix < 2; ix ++ ) {
			for ( int iz = 0; iz < 2; iz ++ ) {
				vec2 lp = ( cellL + vec2( float( ix ), float( iz ) ) + 0.5 ) * uLampPeriod;
				vec3 toL = vec3( lp.x - p.x, uLampY - vWorld.y, lp.y - p.y );
				float d2L = dot( toL, toL );
				vec3 Ld = toL * inversesqrt( max( d2L, 1e-4 ) );
				vec3 Hl = normalize( Ld + V );
				float sp = pow( max( dot( N, Hl ), 0.0 ), uLampGloss );
				lampSpec += vec3( sp / ( 1.0 + d2L * 0.01 ) );
			}
		}
		lampSpec *= uLampSpec * light * uLampGain;
	}

	vec3 col = mix( bottom, refl, F );
	col += uCeilColor * lampSpec;
	col += uTorchColor * torchSpec;

	// ── 雾：与 FogExp2 同式 ──
	float fogFactor = 1.0 - exp( - uFogDensity * uFogDensity * vViewZ * vViewZ );
	col = mix( col, uFogColor, clamp( fogFactor, 0.0, 1.0 ) );

	gl_FragColor = vec4( col, 1.0 );

	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
