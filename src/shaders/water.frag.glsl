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
	vec2 cu = p / uCausticsPeriod;
	float cdetail = 1.0 - smoothstep( 0.08, 0.35, max( fwidth( cu.x ), fwidth( cu.y ) ) );
	// 焦散按“围绕 1 的调制”加：亮线提亮、暗处压暗，平均亮度不变（直接加会把整片池底抬亮）
	float cz = min( caustics( cu, uTime * 0.6 ), 1.6 );
	bottom *= 1.0 + ( cz - 0.85 ) * uCaustics * cdetail;
	bottom = mix( bottom, uDeepColor, clamp( vDepth / uDeepRange, 0.0, 1.0 ) * uDeepMix );
	bottom *= light;

	vec3 col = mix( bottom, refl, F );

	// ── 雾：与 FogExp2 同式 ──
	float fogFactor = 1.0 - exp( - uFogDensity * uFogDensity * vViewZ * vViewZ );
	col = mix( col, uFogColor, clamp( fogFactor, 0.0, 1.0 ) );

	gl_FragColor = vec4( col, 1.0 );

	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
