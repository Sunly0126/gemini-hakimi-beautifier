/**
 * Gemini Hakimi Beautifier - 配置定义与校验模块
 * 阶段 2.6：存储拆分（轻量配置 + 独立壁纸）、输入框局部细腻氛围微效、侧边栏与多配色/冰霜边框配置，预留阶段 3/4 桌宠区块。
 */
(function initGHBConfig(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});

  /** 本地轻量配置存储键名（不含壁纸大体积 DataURL） */
  const CONFIG_STORAGE_KEY = 'ghb_config';
  /** 独立壁纸存储键名（仅在壁纸模式按需异步加载） */
  const WALLPAPER_STORAGE_KEY = 'ghb_wallpaper';
  /** 独立自定义桌宠存储键名（仅在选用自定义角色或打开宠物管理栏时按需异步加载） */
  const CUSTOM_PETS_STORAGE_KEY = 'ghb_custom_pets';
  /** 默认内置 Gemini 娘角色 ID */
  const BUILTIN_PET_ID = 'builtin_gemini';
  /** 自定义角色最多收藏数量与体积上限 */
  const PET_MAX_CUSTOM_COUNT = 12;
  const PET_MAX_MEDIA_BYTES = 3 * 1024 * 1024;
  const PET_MAX_SPRITE_BYTES = 6 * 1024 * 1024;
  /** 旧版合并存储键名（用于首次启动自动无损迁移） */
  const LEGACY_STORAGE_KEY = 'ghb_config_v1';
  /** 兼容别名 */
  const STORAGE_KEY = CONFIG_STORAGE_KEY;

  /** 本地壁纸压缩参数：长边上限 1920px，默认 WebP 质量 0.82，目标体积控制在 350KB 左右 */
  const WALLPAPER_MAX_DIMENSION = 1920;
  const WALLPAPER_DEFAULT_QUALITY = 0.82;
  const TARGET_WALLPAPER_BYTES = 350 * 1024;
  const MAX_WALLPAPER_BYTES = 550 * 1024;

  /** 4 套内置护眼纯色预设 */
  const EYE_CARE_PRESETS = Object.freeze([
    Object.freeze({
      id: 'bean-green',
      name: '豆沙护眼绿',
      hex: '#DCE8DF',
      tone: 'light',
      desc: '低饱和柔和绿意，缓解长时间阅读疲劳'
    }),
    Object.freeze({
      id: 'xuan-paper',
      name: '宣纸暖白',
      hex: '#F3EFE6',
      tone: 'light',
      desc: '温润纸质感，柔化纯白屏幕刺眼眩光'
    }),
    Object.freeze({
      id: 'morandi-gray',
      name: '莫兰迪柔灰',
      hex: '#E8E5DF',
      tone: 'light',
      desc: '中性低对比柔灰，沉静专注不抢眼'
    }),
    Object.freeze({
      id: 'night-charcoal',
      name: '深夜柔炭',
      hex: '#1E2028',
      tone: 'dark',
      desc: '柔和炭黑底色，适合夜间暗光环境'
    })
  ]);

  /** 4 套内置低饱和护眼渐变预设 */
  const EYE_CARE_GRADIENTS = Object.freeze([
    Object.freeze({
      id: 'morning-mint',
      name: '清晨薄荷',
      start: '#DCE8DF',
      end: '#EBF2EE',
      angle: 135,
      tone: 'light',
      desc: '清爽柔绿渐变，自然透气护眼'
    }),
    Object.freeze({
      id: 'mist-starlight',
      name: '柔雾星光',
      start: '#E7E4F5',
      end: '#F4EBF3',
      angle: 135,
      tone: 'light',
      desc: '低饱和淡紫粉雾，柔和梦幻不刺眼'
    }),
    Object.freeze({
      id: 'warm-apricot-paper',
      name: '暖杏宣纸',
      start: '#F4EFE6',
      end: '#E9E2D4',
      angle: 135,
      tone: 'light',
      desc: '温润宣纸暖杏色调，适合长时间阅读'
    }),
    Object.freeze({
      id: 'deep-space-glow',
      name: '深空微光',
      start: '#1C1F2B',
      end: '#272436',
      angle: 135,
      tone: 'dark',
      desc: '静谧深空微紫炭色，适配夜间暗色环境'
    })
  ]);

  /** 悬浮球默认位置（靠右侧偏上，默认避开右下角发送按钮） */
  const DEFAULT_FAB_POSITION = Object.freeze({
    custom: false,
    anchorX: 'right',
    offsetX: 16,
    anchorY: 'bottom',
    offsetY: 110
  });

  /** 4 套高清浮卡模式：对话卡片护眼底色预设 */
  const FLOATING_CARD_PRESETS = Object.freeze([
    Object.freeze({
      id: 'xuan-paper-soft',
      name: '宣纸柔白',
      hex: '#FAF7F2',
      tone: 'light',
      desc: '默认推荐：温润宣纸柔白底色，久读舒适护眼'
    }),
    Object.freeze({
      id: 'bean-green-soft',
      name: '豆沙浅绿',
      hex: '#EDF5EF',
      tone: 'light',
      desc: '清透低饱和豆沙绿意，柔和缓解视觉疲劳'
    }),
    Object.freeze({
      id: 'starlight-mist',
      name: '星光薄雾',
      hex: '#F4F1FA',
      tone: 'light',
      desc: '微醺星雾浅紫白，轻盈通透带淡淡梦幻感'
    }),
    Object.freeze({
      id: 'night-charcoal-card',
      name: '深夜柔炭',
      hex: '#1E212B',
      tone: 'dark',
      desc: '深色壁纸/暗色模式专用，自动高对比清晰可读'
    })
  ]);

  /** 4 种高清浮卡对话卡片边框小设计 */
  const CARD_BORDER_STYLES = Object.freeze([
    Object.freeze({
      id: 'starlight_corner',
      name: '星光角饰',
      desc: '柔和淡紫蓝 1px 细描边，右上角与左下角点缀极小半透明四角星（✦）微光',
      preview: 'linear-gradient(135deg, #8E95F5 0%, #D9D3FA 55%, #F2C9E6 100%)'
    }),
    Object.freeze({
      id: 'frost_edge',
      name: '冰晶微边',
      desc: '清透淡冰蓝细边框与顶部柔和反光高光，角落点缀极淡冰晶雪花小角标',
      preview: 'linear-gradient(135deg, #7CCBF5 0%, #E7F7FF 55%, #A3D9FA 100%)'
    }),
    Object.freeze({
      id: 'bookmark',
      name: '手账书签',
      desc: '极淡 1px 描边 + Gemini 回复左侧（用户右侧）3px 柔和圆角渐变色条',
      preview: 'linear-gradient(180deg, #8BA6E9 0%, #8FC5B0 55%, #D9B89C 100%)'
    }),
    Object.freeze({
      id: 'glass_pure',
      name: '极简玻璃',
      desc: '干净的 1px 液态玻璃亮边与柔和悬浮投影，无额外角标点缀',
      preview: 'linear-gradient(135deg, rgba(255,255,255,0.88) 0%, rgba(210,224,236,0.48) 100%)'
    })
  ]);

  /** 高清浮卡模式：Gemini 回复卡片宽度三档预设 */
  const FLOATING_CARD_WIDTHS = Object.freeze([
    Object.freeze({
      id: 'compact',
      name: '紧凑',
      maxWidthPx: 660,
      label: '紧凑 (660px)',
      desc: '更紧凑居中，四周留出更大面积清晰背景视野'
    }),
    Object.freeze({
      id: 'medium',
      name: '适中',
      maxWidthPx: 760,
      label: '适中 (760px)',
      desc: '默认推荐：均衡正文阅读宽度与背景留白比例'
    }),
    Object.freeze({
      id: 'wide',
      name: '宽松',
      maxWidthPx: 880,
      label: '宽松 (880px)',
      desc: '适合宽屏查看长代码块与多列表格'
    })
  ]);

  /** 6 套侧边栏独立不透明护眼纯色预设 */
  const SIDEBAR_PRESETS = Object.freeze([
    Object.freeze({
      id: 'sidebar-xuan-paper',
      name: '宣纸柔白',
      hex: '#F6F2EA',
      tone: 'light',
      desc: '默认推荐：温润宣纸柔白，清晰舒眼不刺目'
    }),
    Object.freeze({
      id: 'sidebar-bean-green',
      name: '豆沙浅绿',
      hex: '#E4EFE7',
      tone: 'light',
      desc: '清新低饱和豆沙浅绿，柔和护眼'
    }),
    Object.freeze({
      id: 'sidebar-morandi-gray',
      name: '莫兰迪暖灰',
      hex: '#ECE9E4',
      tone: 'light',
      desc: '沉静中性暖灰，低调百搭'
    }),
    Object.freeze({
      id: 'sidebar-minimal-gray',
      name: '极简浅灰',
      hex: '#F3F5F8',
      tone: 'light',
      desc: '干净清爽极简浅灰，现代通透'
    }),
    Object.freeze({
      id: 'sidebar-night-charcoal',
      name: '深夜柔炭',
      hex: '#1B1E26',
      tone: 'dark',
      desc: '深邃柔炭纯色，暗色护眼高对比'
    }),
    Object.freeze({
      id: 'sidebar-dusk-blue',
      name: '暮色深蓝',
      hex: '#1E2430',
      tone: 'dark',
      desc: '沉静暮色深蓝，夜间专注耐看'
    })
  ]);

  /** 5 种输入框美学边框风格定义 */
  const INPUT_BOX_STYLES = Object.freeze([
    Object.freeze({
      id: 'starlight',
      name: '星光流光',
      desc: '双色流光柔和环绕流动，聚焦打字时光效微增强',
      preview: 'linear-gradient(135deg, #7C83FD 0%, #B784F7 52%, #F4A7D6 100%)',
      usesColorScheme: true
    }),
    Object.freeze({
      id: 'morandi',
      name: '莫兰迪呼吸',
      desc: '低饱和护眼柔雾渐变，缓慢呼吸发光不刺眼',
      preview: 'linear-gradient(135deg, #8FB09E 0%, #9EB2C2 55%, #CFC6B6 100%)',
      usesColorScheme: true
    }),
    Object.freeze({
      id: 'frost',
      name: '冬日冰霜',
      desc: '冰蓝半透明霜冻光泽，上沿点缀细腻霜晶与 1px 冰面高光',
      preview: 'linear-gradient(135deg, #7DD3FC 0%, #E0F5FF 55%, #93C5FD 100%)',
      usesColorScheme: true
    }),
    Object.freeze({
      id: 'glass',
      name: '极简毛玻璃',
      desc: '通透轻盈细边与微光高光，克制耐看',
      preview: 'linear-gradient(135deg, rgba(255,255,255,0.75) 0%, rgba(210,224,230,0.45) 100%)',
      usesColorScheme: false
    }),
    Object.freeze({
      id: 'none',
      name: '原生无特效',
      desc: '保持 Gemini 原生输入框边框与质感',
      preview: 'linear-gradient(135deg, #4b525c 0%, #2f343c 100%)',
      usesColorScheme: false
    })
  ]);

  /** 6 套输入框边框配色预设（作用于 starlight / morandi / frost 高光色） */
  const BORDER_COLOR_PRESETS = Object.freeze([
    Object.freeze({
      id: 'starlight-purple',
      name: '星光幻紫',
      color1: '#7C83FD',
      color2: '#F4A7D6',
      desc: '经典蓝紫与星粉渐变，梦幻柔和'
    }),
    Object.freeze({
      id: 'ice-glaze',
      name: '冰雪琉璃',
      color1: '#6EC8F5',
      color2: '#C7ECFF',
      desc: '清透冰蓝琉璃光泽，与冬日冰霜绝配'
    }),
    Object.freeze({
      id: 'sakura-snow',
      name: '初雪樱粉',
      color1: '#F29CB8',
      color2: '#F9D8E4',
      desc: '低饱和樱花粉融初雪柔粉，轻盈甜美'
    }),
    Object.freeze({
      id: 'matcha-breeze',
      name: '抹茶清风',
      color1: '#85B39A',
      color2: '#C6D8B6',
      desc: '柔和抹茶绿与微风嫩绿，久看护眼'
    }),
    Object.freeze({
      id: 'sunset-amber',
      name: '落日琥珀',
      color1: '#EE9E64',
      color2: '#F6D18F',
      desc: '温润暖阳琥珀金，沉静温暖'
    }),
    Object.freeze({
      id: 'aurora-cyan',
      name: '极光青紫',
      color1: '#5ECBC4',
      color2: '#9E8CFA',
      desc: '极光青翠过渡柔幻薰衣草紫'
    })
  ]);

  /** 输入框四层美学氛围主题表（数据驱动：新增主题只需向此数组与 input-fx-themes.js 追加即可） */
  const INPUT_FX_THEMES = Object.freeze([
    Object.freeze({
      id: 'none',
      name: '关闭特效',
      tag: '零开销',
      desc: '直接卸载四层美学画布与监听，彻底零性能开销',
      swatch: 'linear-gradient(135deg, #3c424d 0%, #252930 100%)',
      preview: 'linear-gradient(135deg, #3c424d 0%, #252930 100%)'
    }),
    Object.freeze({
      id: 'frost_snow',
      name: '冬日窗霜飘雪',
      tag: '推荐 · 窗霜',
      desc: '两头收尖的薄积雪顶带、左右四角细腻树枝状窗霜冰晶与上沿轻缓细雪尘，深浅底色自动适配',
      swatch: 'linear-gradient(135deg, #8BB8D9 0%, #D9EAF7 56%, #EEF6FC 100%)',
      preview: 'linear-gradient(135deg, #8BB8D9 0%, #D9EAF7 56%, #EEF6FC 100%)'
    }),
    Object.freeze({
      id: 'spring_rain',
      name: '春雨雾窗 · 凝露',
      tag: '雾窗 · 水珠',
      desc: '青灰水润边线悬垂透明微珠、四角薄雾折射凝露，配极淡斜向雨丝与落沿微涟漪',
      swatch: 'linear-gradient(135deg, #7FA3A8 0%, #C6DCDE 56%, #E8F1F2 100%)',
      preview: 'linear-gradient(135deg, #7FA3A8 0%, #C6DCDE 56%, #E8F1F2 100%)'
    }),
    Object.freeze({
      id: 'starlight_mist',
      name: '浅夜星雾 · 极光',
      tag: '柔纱 · 星尘',
      desc: '雾紫与浅青蓝柔纱微光带、极细星座连线与银白新月弧，伴针尖微光星尘缓慢呼吸上浮',
      swatch: 'linear-gradient(135deg, #8B88C6 0%, #8CB8CA 56%, #DDE6F5 100%)',
      preview: 'linear-gradient(135deg, #8B88C6 0%, #8CB8CA 56%, #DDE6F5 100%)'
    }),
    Object.freeze({
      id: 'sakura_letter',
      name: '落樱微风 · 花笺',
      tag: '花笺 · 落樱',
      desc: '一角淡彩花枝剪影与静卧落瓣、茶粉水彩内晕配手账双细边，3~5 片微瓣带立体翻转轻掠',
      swatch: 'linear-gradient(135deg, #C7A2A0 0%, #E7CDD0 56%, #F6ECEA 100%)',
      preview: 'linear-gradient(135deg, #C7A2A0 0%, #E7CDD0 56%, #F6ECEA 100%)'
    }),
    Object.freeze({
      id: 'ink_bamboo',
      name: '素墨竹影 · 云烟',
      tag: '水墨 · 云烟',
      desc: '上沿远山淡墨脊、一角微风轻曳的水墨细竹叶与宣纸墨晕，薄烟云气横向缓移、发送时竹影轻颤',
      swatch: 'linear-gradient(135deg, #6E7F7D 0%, #B4C0BC 56%, #E5E9E6 100%)',
      preview: 'linear-gradient(135deg, #6E7F7D 0%, #B4C0BC 56%, #E5E9E6 100%)'
    }),
    Object.freeze({
      id: 'autumn_sun',
      name: '初秋暖阳 · 碎叶',
      tag: '暖阳 · 碎叶',
      desc: '顶沿静卧焦糖浅杏小落叶、角落斜洒斑驳午后暖阳光斑与香槟双细边，逆光暖金微尘缓缓浮动',
      swatch: 'linear-gradient(135deg, #BE956C 0%, #DEC3A2 56%, #F3E8D8 100%)',
      preview: 'linear-gradient(135deg, #BE956C 0%, #DEC3A2 56%, #F3E8D8 100%)'
    })
  ]);

  /** 兼容旧引用别名 */
  const EFFECT_TYPES = INPUT_FX_THEMES;

  /** 粒子密度档位标签（1=低，2=中，3=高） */
  const EFFECT_DENSITY_LABELS = Object.freeze({
    1: '低',
    2: '中',
    3: '高'
  });

  /** 桌宠停靠位置选项（默认靠右，避开左侧输入视线） */
  const PET_POSITIONS = Object.freeze([
    Object.freeze({ id: 'left', name: '靠左' }),
    Object.freeze({ id: 'center', name: '居中' }),
    Object.freeze({ id: 'right', name: '靠右' })
  ]);

  /** 桌宠尺寸快捷档（16:9 高度基准：迷你 130 / 标准 180 / 大号 240） */
  const PET_SIZE_PRESETS = Object.freeze([
    Object.freeze({ id: 'mini', name: '迷你 130', sizePx: 130 }),
    Object.freeze({ id: 'standard', name: '标准 180', sizePx: 180 }),
    Object.freeze({ id: 'large', name: '大号 240', sizePx: 240 })
  ]);

  /** 桌宠动作倍速快捷档（1.0x 原速 / 1.3x 灵动 / 1.6x 活泼） */
  const PET_SPEED_PRESETS = Object.freeze([
    Object.freeze({ id: 'normal', name: '1.0x 原速', rate: 1.0 }),
    Object.freeze({ id: 'lively', name: '1.3x 灵动', rate: 1.3 }),
    Object.freeze({ id: 'energetic', name: '1.6x 活泼', rate: 1.6 })
  ]);

  /** 真实扫描到的 VP9-Alpha WebM 桌宠动作清单（对应 assets/pet/webm/*.webm） */
  const PET_ANIMATIONS = Object.freeze([
    Object.freeze({ id: 'idle', file: 'idle.webm', label: '待机呼吸 (idle)', category: 'core' }),
    Object.freeze({ id: 'work_wait', file: 'work_wait.webm', label: '专注倾听 (work_wait)', category: 'work' }),
    Object.freeze({ id: 'work_think', file: 'work_think.webm', label: '认真思考 (work_think)', category: 'work' }),
    Object.freeze({ id: 'work_tool', file: 'work_tool.webm', label: '翻查资料 (work_tool)', category: 'work' }),
    Object.freeze({ id: 'work_result', file: 'work_result.webm', label: '整理结果 (work_result)', category: 'work' }),
    Object.freeze({ id: 'work_success', file: 'work_success.webm', label: '完成庆祝 (work_success)', category: 'work' }),
    Object.freeze({ id: 'work_error', file: 'work_error.webm', label: '疑惑呆住 (work_error)', category: 'work' }),
    Object.freeze({ id: 'click_happy', file: 'click_happy.webm', label: '开心笑颜 (click_happy)', category: 'click' }),
    Object.freeze({ id: 'click_shy', file: 'click_shy.webm', label: '害羞捂脸 (click_shy)', category: 'click' }),
    Object.freeze({ id: 'click_tickle', file: 'click_tickle.webm', label: '怕痒扭扭 (click_tickle)', category: 'click' }),
    Object.freeze({ id: 'click_tsundere', file: 'click_tsundere.webm', label: '傲娇撇嘴 (click_tsundere)', category: 'click' }),
    Object.freeze({ id: 'click_wave', file: 'click_wave.webm', label: '挥手问好 (click_wave)', category: 'click' }),
    Object.freeze({ id: 'eat_token', file: 'eat_token.webm', label: '偷吃 Token (eat_token)', category: 'ambient' }),
    Object.freeze({ id: 'drag', file: 'drag.webm', label: '拎起拖拽 (drag)', category: 'drag' }),
    Object.freeze({ id: 'move_step', file: 'move_step.webm', label: '轻步挪动 (move_step)', category: 'ambient' }),
    Object.freeze({ id: 'move_crab', file: 'move_crab.webm', label: '螃蟹横步 (move_crab)', category: 'ambient' }),
    Object.freeze({ id: 'move_run', file: 'move_run.webm', label: '活力小跑 (move_run)', category: 'ambient' }),
    Object.freeze({ id: 'turn', file: 'turn.webm', label: '轻盈转身 (turn)', category: 'ambient' })
  ]);

  /** 真实扫描到的轻萌互动音效清单（对应 assets/pet/sounds/*.wav） */
  const PET_SOUNDS = Object.freeze([
    'alert.wav',
    'bonk.wav',
    'hiss.wav',
    'land.wav',
    'nom.wav',
    'nya.wav',
    'palm.wav'
  ]);

  /** 各滑块参数范围常量 */
  const LIMITS = Object.freeze({
    blurPx: Object.freeze({ min: 0, max: 24 }),
    overlayOpacity: Object.freeze({ min: 0, max: 85 }),
    contentTransparency: Object.freeze({ min: 0, max: 100 }),
    floatingBgBlurPx: Object.freeze({ min: 0, max: 12 }),
    floatingBgDim: Object.freeze({ min: 0, max: 45 }),
    cardOpacity: Object.freeze({ min: 70, max: 98 }),
    cardBlurPx: Object.freeze({ min: 0, max: 20 }),
    eyeCareWarmth: Object.freeze({ min: 0, max: 40 }),
    gradientAngle: Object.freeze({ min: 0, max: 360 }),
    sidebarOpacity: Object.freeze({ min: 10, max: 100 }),
    inputBgOpacity: Object.freeze({ min: 30, max: 100 }),
    inputBlurPx: Object.freeze({ min: 0, max: 24 }),
    inputBorderRadius: Object.freeze({ min: 16, max: 36 }),
    inputGlowIntensity: Object.freeze({ min: 0, max: 100 }),
    effectDensity: Object.freeze({ min: 1, max: 3 }),
    effectSpeed: Object.freeze({ min: 30, max: 200 }),
    petSizePx: Object.freeze({ min: 100, max: 280 }),
    petOffsetX: Object.freeze({ min: -260, max: 260 }),
    petOffsetY: Object.freeze({ min: -60, max: 40 }),
    petPlaybackRate: Object.freeze({ min: 0.8, max: 2.0 })
  });

  /** 面板模块注册表元信息（阶段 1 护眼与背景 + 阶段 2 输入框美化 + 阶段 2.5 氛围特效 + 阶段 3 小桌宠） */
  const PANEL_SECTIONS = Object.freeze([
    Object.freeze({
      id: 'background',
      title: '护眼与背景',
      stage: 1,
      enabled: true
    }),
    Object.freeze({
      id: 'inputBox',
      title: '输入框美化',
      stage: 2,
      enabled: true
    }),
    Object.freeze({
      id: 'effects',
      title: '氛围特效',
      stage: 2.5,
      enabled: true
    }),
    Object.freeze({
      id: 'pet',
      title: '小桌宠',
      stage: 3,
      enabled: true
    })
  ]);

  /** 默认配置（分模块结构） */
  const DEFAULT_CONFIG = Object.freeze({
    version: 1,
    enabled: true,

    /** 区块 1：背景系统 */
    background: Object.freeze({
      /** 背景模式：'native' | 'solid' | 'image' | 'floating_cards' */
      mode: 'native',
      /** 纯色子模式：'pure'（纯纯色） | 'gradient'（渐变色） */
      solidType: 'pure',
      /** 纯纯色模式 Hex 色值 */
      solidColor: '#DCE8DF',
      /** 渐变色模式起始色 Hex */
      gradientStart: '#DCE8DF',
      /** 渐变色模式结束色 Hex */
      gradientEnd: '#EBF2EE',
      /** 渐变角度（0 ~ 360°，默认 135°） */
      gradientAngle: 135,
      /** 本地上传壁纸（运行时内存态缓存，持久化单独存于 ghb_wallpaper） */
      imageDataUrl: '',
      /** 是否已在独立壁纸存储中保存自定义壁纸 */
      hasWallpaper: false,
      /** 壁纸元信息（仅用于 UI 展示） */
      imageMeta: Object.freeze({
        name: '',
        width: 0,
        height: 0,
        sizeBytes: 0
      }),
      /** 柔光壁纸模式：背景模糊度（0 ~ 24 px） */
      blurPx: 4,
      /** 柔光壁纸模式：护眼压暗 / 柔光遮罩强度（0 ~ 85 %） */
      overlayOpacity: 24,
      /** 柔光壁纸模式：遮罩风格 'dark'（护眼压暗） | 'soft'（柔光滤雾） */
      overlayTone: 'dark',
      /** 柔光壁纸模式：主内容区背景通透度（0 ~ 100 %，越高越透出底层壁纸） */
      contentTransparency: 48,
      /** 高清浮卡模式：背景清晰模糊度（0 ~ 12 px，默认 0px 保持原图清晰） */
      floatingBgBlurPx: 0,
      /** 高清浮卡模式：轻柔防眩压暗（0 ~ 45 %，默认 8%） */
      floatingBgDim: 8,
      /** 高清浮卡模式：悬浮护眼对话卡片底色（默认宣纸柔白 #FAF7F2） */
      cardBgColor: '#FAF7F2',
      /** 高清浮卡模式：卡片不透明度（70 ~ 98 %，默认 88%） */
      cardOpacity: 88,
      /** 高清浮卡模式：卡片毛玻璃模糊度（0 ~ 20 px，默认 0px 关闭卡片毛玻璃以保障长对话流畅度；调至 >0px 时仅作用于最新 2 轮） */
      cardBlurPx: 0,
      /** 高清浮卡模式：卡片边框小设计 'starlight_corner' | 'frost_edge' | 'bookmark' | 'glass_pure' */
      cardBorderStyle: 'starlight_corner',
      /** 高清浮卡模式：Gemini 回复卡片最大宽度档位 'compact'(660px) | 'medium'(760px) | 'wide'(880px) */
      cardWidth: 'medium'
    }),

    /** 悬浮球位置配置（支持自由拖拽并按相对视口边缘持久化） */
    fabPosition: DEFAULT_FAB_POSITION,

    /** 区块 2：独立护眼模式与代码块柔化 */
    eyeCare: Object.freeze({
      /** 是否启用顶层低蓝光暖色滤镜（在任意背景模式下均可叠加） */
      enabled: false,
      /** 暖度（0 ~ 40 %，默认 18%） */
      warmth: 18,
      /** 是否启用代码块护眼柔化（将原生纯黑代码块柔化为深柔炭灰与细边框） */
      softenCodeBlock: false
    }),

    /** 侧边栏外观配置（同时适配收起态与展开态，采用 100% 不透明独立纯色防壁纸干扰） */
    sidebar: Object.freeze({
      /** 模式：'solid'（独立不透明纯色，默认） | 'native'（原生默认） */
      mode: 'solid',
      /** 独立纯色 Hex（默认宣纸柔白） */
      customColor: '#F6F2EA',
      /** 兼容保留字段（独立纯色模式恒定 100% 不透明） */
      opacity: 100
    }),

    /** 区块 3：阶段 2 & 2.5 —— 输入框美学边框、配色与质感 */
    inputBox: Object.freeze({
      /** 边框风格：'none' | 'starlight'（默认） | 'morandi' | 'frost' | 'glass' */
      style: 'starlight',
      /** 边框配色预设 ID：6 套内置预设或 'custom' */
      borderColorPreset: 'starlight-purple',
      /** 边框配色颜色 1 */
      borderColor1: '#7C83FD',
      /** 边框配色颜色 2 */
      borderColor2: '#F4A7D6',
      /** 输入框背景不透明度（30 ~ 100 %，默认 78%） */
      bgOpacity: 78,
      /** 输入框毛玻璃模糊度（0 ~ 24 px，默认 10px） */
      blurPx: 10,
      /** 输入框圆角弧度（16 ~ 36 px，默认 24px） */
      borderRadius: 24,
      /** 边框发光强度（0 ~ 100 %，默认 55%） */
      glowIntensity: 55
    }),

    /** 区块 3.5：阶段 2.7 —— 输入框四层美学氛围主题 */
    effects: Object.freeze({
      /** 氛围主题 ID：'none' | 'frost_snow'（默认推荐） | 'spring_rain' | 'starlight_mist' */
      type: 'frost_snow',
      /** 粒子密度：1（低，默认） | 2（中） | 3（高） */
      density: 1,
      /** 飘落/微动速度百分比（30 ~ 200，默认 100 即 1.0x） */
      speed: 100,
      /** 随对话微积累（默认开启：对话越长，积雪/凝露/星尘微幅丰富，新对话自动清零） */
      conversationAccumulation: true
    }),

    /** 区块 4：多源桌宠引擎（默认原生 VP9-Alpha 透明 WebM Gemini 娘 + codex 精灵图 + 本地 PNG/GIF） */
    pet: Object.freeze({
      /** 是否显示桌宠（总开关，默认开启） */
      enabled: true,
      /** 当前选中的角色 ID（默认 builtin_gemini 即内置 Gemini 娘真动画） */
      activePetId: BUILTIN_PET_ID,
      /** 当前角色渲染来源：'builtin_webm' | 'codex_sprite' | 'custom_media' */
      activePetSource: 'builtin_webm',
      /** 16:9 渲染高度（100 ~ 280 px，默认 175px，宽度按 16:9 自动等比展开） */
      sizePx: 175,
      /** 水平停靠位置：'left' | 'center' | 'right'（默认靠右，避开左侧打字视线） */
      position: 'right',
      /** 水平微调偏移（-260 ~ +260 px，默认 0px；同步支持鼠标拖动微调） */
      offsetX: 0,
      /** 垂直贴合微调（-60 ~ +40 px，默认 -16px：负值下沉抵消 16:9 底部透明留白，正值上抬） */
      offsetY: -16,
      /** 动作播放倍速（0.8 ~ 2.0，步长 0.05，默认 1.3x 灵动） */
      playbackRate: 1.3,
      /** 水平镜像翻转（默认 false） */
      flipX: false,
      /** 勿扰模式（开启后暂停自主随机闲逛动作，仅响应 AI 状态与主动点击，默认 false） */
      doNotDisturb: false,
      /** 互动音效开关（默认关闭，避免在安静环境突然出声） */
      soundEnabled: false
    }),

    /** 区块 5：右侧极简长对话导航目录 */
    chatNav: Object.freeze({
      /** 是否启用右侧极简长对话导航目录（默认开启） */
      enabled: true,
      /** 窄屏（窗口宽度 < 900px）时自动隐藏，避免挤占阅读区（默认开启） */
      autoHideNarrow: true
    })
  });

  /**
   * 简易深拷贝（仅处理 JSON 兼容配置对象）
   * @template T
   * @param {T} obj
   * @returns {T}
   */
  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  /**
   * 数值范围钳制
   * @param {unknown} value
   * @param {number} min
   * @param {number} max
   * @param {number} fallback
   * @returns {number}
   */
  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
  }

  /**
   * 规范化 Hex 颜色字符串（支持 #RGB / #RRGGBB）
   * @param {unknown} input
   * @param {string} fallback
   * @returns {string}
   */
  function normalizeHex(input, fallback) {
    if (typeof input !== 'string') return fallback;
    let raw = input.trim().toUpperCase();
    if (!raw.startsWith('#')) raw = '#' + raw;
    if (/^#[0-9A-F]{3}$/.test(raw)) {
      raw = '#' + raw[1] + raw[1] + raw[2] + raw[2] + raw[3] + raw[3];
    }
    return /^#[0-9A-F]{6}$/.test(raw) ? raw : fallback;
  }

  /**
   * 将合法 Hex 颜色解析为 RGB 数组
   * @param {string} hex
   * @param {string} [fallback]
   * @returns {[number, number, number]}
   */
  function hexToRgb(hex, fallback = '#DCE8DF') {
    const valid = normalizeHex(hex, fallback);
    return [
      parseInt(valid.slice(1, 3), 16),
      parseInt(valid.slice(3, 5), 16),
      parseInt(valid.slice(5, 7), 16)
    ];
  }

  /**
   * 计算 Hex 颜色相对亮度（0 ~ 1）
   * @param {string} hex
   * @returns {number}
   */
  function getHexLuminance(hex) {
    const [r, g, b] = hexToRgb(hex);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  /**
   * 判断 Hex 颜色是否为深色（基于相对亮度）
   * @param {string} hex
   * @returns {boolean}
   */
  function isDarkHex(hex) {
    return getHexLuminance(hex) < 0.5;
  }

  /**
   * 将两个 Hex 颜色按权重线性混合（ratio=0 返回 hexA，ratio=1 返回 hexB）
   * @param {string} hexA
   * @param {string} hexB
   * @param {number} [ratio]
   * @returns {string}
   */
  function mixHex(hexA, hexB, ratio = 0.5) {
    const t = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0.5));
    const [r1, g1, b1] = hexToRgb(hexA);
    const [r2, g2, b2] = hexToRgb(hexB);
    const toHex = (n) => Math.round(n).toString(16).padStart(2, '0').toUpperCase();
    return `#${toHex(r1 + (r2 - r1) * t)}${toHex(g1 + (g2 - g1) * t)}${toHex(b1 + (b2 - b1) * t)}`;
  }

  /**
   * 合并并校验配置，确保字段完整且数值安全
   * @param {Partial<typeof DEFAULT_CONFIG> | null | undefined} raw
   * @returns {typeof DEFAULT_CONFIG}
   */
  function normalizeConfig(raw) {
    const base = deepClone(DEFAULT_CONFIG);
    if (!raw || typeof raw !== 'object') {
      return base;
    }

    if (typeof raw.enabled === 'boolean') {
      base.enabled = raw.enabled;
    }

    // 规范化 background 区块
    const rawBg = raw.background && typeof raw.background === 'object' ? raw.background : {};
    if (
      rawBg.mode === 'native' ||
      rawBg.mode === 'solid' ||
      rawBg.mode === 'image' ||
      rawBg.mode === 'floating_cards'
    ) {
      base.background.mode = rawBg.mode;
    }
    base.background.solidType = rawBg.solidType === 'gradient' ? 'gradient' : 'pure';
    base.background.solidColor = normalizeHex(rawBg.solidColor, base.background.solidColor);
    base.background.gradientStart = normalizeHex(rawBg.gradientStart, base.background.gradientStart);
    base.background.gradientEnd = normalizeHex(rawBg.gradientEnd, base.background.gradientEnd);
    base.background.gradientAngle = clampNumber(
      rawBg.gradientAngle,
      LIMITS.gradientAngle.min,
      LIMITS.gradientAngle.max,
      base.background.gradientAngle
    );

    if (typeof rawBg.imageDataUrl === 'string' && rawBg.imageDataUrl.startsWith('data:image/')) {
      base.background.imageDataUrl = rawBg.imageDataUrl;
    } else {
      base.background.imageDataUrl = '';
    }

    if (rawBg.imageMeta && typeof rawBg.imageMeta === 'object') {
      base.background.imageMeta = {
        name: typeof rawBg.imageMeta.name === 'string' ? rawBg.imageMeta.name.slice(0, 120) : '',
        width: clampNumber(rawBg.imageMeta.width, 0, 10000, 0),
        height: clampNumber(rawBg.imageMeta.height, 0, 10000, 0),
        sizeBytes: clampNumber(rawBg.imageMeta.sizeBytes, 0, 10 * 1024 * 1024, 0)
      };
    }

    base.background.hasWallpaper = Boolean(
      base.background.imageDataUrl ||
        rawBg.hasWallpaper === true ||
        (base.background.imageMeta && base.background.imageMeta.sizeBytes > 0)
    );

    base.background.blurPx = clampNumber(
      rawBg.blurPx,
      LIMITS.blurPx.min,
      LIMITS.blurPx.max,
      base.background.blurPx
    );
    base.background.overlayOpacity = clampNumber(
      rawBg.overlayOpacity,
      LIMITS.overlayOpacity.min,
      LIMITS.overlayOpacity.max,
      base.background.overlayOpacity
    );
    base.background.overlayTone = rawBg.overlayTone === 'soft' ? 'soft' : 'dark';
    base.background.contentTransparency = clampNumber(
      rawBg.contentTransparency,
      LIMITS.contentTransparency.min,
      LIMITS.contentTransparency.max,
      base.background.contentTransparency
    );

    // 规范化高清浮卡模式专属参数
    base.background.floatingBgBlurPx = clampNumber(
      rawBg.floatingBgBlurPx,
      LIMITS.floatingBgBlurPx.min,
      LIMITS.floatingBgBlurPx.max,
      base.background.floatingBgBlurPx
    );
    base.background.floatingBgDim = clampNumber(
      rawBg.floatingBgDim,
      LIMITS.floatingBgDim.min,
      LIMITS.floatingBgDim.max,
      base.background.floatingBgDim
    );
    base.background.cardBgColor = normalizeHex(rawBg.cardBgColor, base.background.cardBgColor);
    base.background.cardOpacity = clampNumber(
      rawBg.cardOpacity,
      LIMITS.cardOpacity.min,
      LIMITS.cardOpacity.max,
      base.background.cardOpacity
    );
    base.background.cardBlurPx = clampNumber(
      rawBg.cardBlurPx,
      LIMITS.cardBlurPx.min,
      LIMITS.cardBlurPx.max,
      base.background.cardBlurPx
    );
    if (
      rawBg.cardBorderStyle === 'starlight_corner' ||
      rawBg.cardBorderStyle === 'frost_edge' ||
      rawBg.cardBorderStyle === 'bookmark' ||
      rawBg.cardBorderStyle === 'glass_pure'
    ) {
      base.background.cardBorderStyle = rawBg.cardBorderStyle;
    }
    if (
      rawBg.cardWidth === 'compact' ||
      rawBg.cardWidth === 'medium' ||
      rawBg.cardWidth === 'wide'
    ) {
      base.background.cardWidth = rawBg.cardWidth;
    }

    // 规范化 eyeCare 区块
    const rawEye = raw.eyeCare && typeof raw.eyeCare === 'object' ? raw.eyeCare : {};
    if (typeof rawEye.enabled === 'boolean') {
      base.eyeCare.enabled = rawEye.enabled;
    }
    base.eyeCare.warmth = clampNumber(
      rawEye.warmth,
      LIMITS.eyeCareWarmth.min,
      LIMITS.eyeCareWarmth.max,
      base.eyeCare.warmth
    );
    if (typeof rawEye.softenCodeBlock === 'boolean') {
      base.eyeCare.softenCodeBlock = rawEye.softenCodeBlock;
    }

    // 规范化 sidebar 区块（自动将旧版 'glass' / 'custom' 无缝迁移为 'solid' 独立不透明纯色）
    const rawSidebar = raw.sidebar && typeof raw.sidebar === 'object' ? raw.sidebar : {};
    if (rawSidebar.mode === 'native') {
      base.sidebar.mode = 'native';
    } else if (
      rawSidebar.mode === 'solid' ||
      rawSidebar.mode === 'glass' ||
      rawSidebar.mode === 'custom'
    ) {
      base.sidebar.mode = 'solid';
    }
    base.sidebar.customColor = normalizeHex(rawSidebar.customColor, base.sidebar.customColor);
    base.sidebar.opacity = 100;

    // 规范化悬浮球位置
    const rawFab = raw.fabPosition && typeof raw.fabPosition === 'object' ? raw.fabPosition : {};
    base.fabPosition = {
      custom: Boolean(rawFab.custom),
      anchorX: rawFab.anchorX === 'left' ? 'left' : 'right',
      offsetX: clampNumber(rawFab.offsetX, 8, 10000, DEFAULT_FAB_POSITION.offsetX),
      anchorY: rawFab.anchorY === 'top' ? 'top' : 'bottom',
      offsetY: clampNumber(rawFab.offsetY, 8, 10000, DEFAULT_FAB_POSITION.offsetY)
    };

    // 规范化 inputBox 区块（阶段 2 & 2.5：输入框美学边框、配色与质感）
    const rawInput = raw.inputBox && typeof raw.inputBox === 'object' ? raw.inputBox : {};
    if (
      rawInput.style === 'none' ||
      rawInput.style === 'starlight' ||
      rawInput.style === 'morandi' ||
      rawInput.style === 'frost' ||
      rawInput.style === 'glass'
    ) {
      base.inputBox.style = rawInput.style;
    }

    const validPresetIds = new Set(BORDER_COLOR_PRESETS.map((p) => p.id));
    if (rawInput.borderColorPreset === 'custom' || validPresetIds.has(rawInput.borderColorPreset)) {
      base.inputBox.borderColorPreset = rawInput.borderColorPreset;
    }
    base.inputBox.borderColor1 = normalizeHex(rawInput.borderColor1, base.inputBox.borderColor1);
    base.inputBox.borderColor2 = normalizeHex(rawInput.borderColor2, base.inputBox.borderColor2);

    // 若所选颜色恰好命中内置预设则自动对齐预设 ID，否则标记为 custom
    const matchedBorderPreset = BORDER_COLOR_PRESETS.find(
      (p) =>
        p.color1.toUpperCase() === base.inputBox.borderColor1.toUpperCase() &&
        p.color2.toUpperCase() === base.inputBox.borderColor2.toUpperCase()
    );
    base.inputBox.borderColorPreset = matchedBorderPreset ? matchedBorderPreset.id : 'custom';

    base.inputBox.bgOpacity = clampNumber(
      rawInput.bgOpacity,
      LIMITS.inputBgOpacity.min,
      LIMITS.inputBgOpacity.max,
      base.inputBox.bgOpacity
    );
    base.inputBox.blurPx = clampNumber(
      rawInput.blurPx,
      LIMITS.inputBlurPx.min,
      LIMITS.inputBlurPx.max,
      base.inputBox.blurPx
    );
    base.inputBox.borderRadius = clampNumber(
      rawInput.borderRadius,
      LIMITS.inputBorderRadius.min,
      LIMITS.inputBorderRadius.max,
      base.inputBox.borderRadius
    );
    base.inputBox.glowIntensity = clampNumber(
      rawInput.glowIntensity,
      LIMITS.inputGlowIntensity.min,
      LIMITS.inputGlowIntensity.max,
      base.inputBox.glowIntensity
    );

    // 规范化 effects 区块（动态校验 INPUT_FX_THEMES，并兼容旧版主题 ID 自动无损映射）
    const rawEffects = raw.effects && typeof raw.effects === 'object' ? raw.effects : {};
    const legacyEffectMap = {
      snow_full: 'frost_snow',
      snow_input: 'frost_snow',
      starlight: 'starlight_mist',
      starlight_input: 'starlight_mist',
      sakura: 'sakura_letter',
      sakura_input: 'sakura_letter'
    };
    const mappedType = legacyEffectMap[rawEffects.type] || rawEffects.type;
    const validThemeIds = new Set(INPUT_FX_THEMES.map((item) => item.id));
    if (typeof mappedType === 'string' && validThemeIds.has(mappedType)) {
      base.effects.type = mappedType;
    }
    base.effects.density = clampNumber(
      rawEffects.density,
      LIMITS.effectDensity.min,
      LIMITS.effectDensity.max,
      base.effects.density
    );
    base.effects.speed = clampNumber(
      rawEffects.speed,
      LIMITS.effectSpeed.min,
      LIMITS.effectSpeed.max,
      base.effects.speed
    );
    if (typeof rawEffects.conversationAccumulation === 'boolean') {
      base.effects.conversationAccumulation = rawEffects.conversationAccumulation;
    }

    // 规范化 pet 区块（多源桌宠配置，兼容旧版 scale 字段平滑迁移）
    const rawPet = raw.pet && typeof raw.pet === 'object' ? raw.pet : {};
    if (typeof rawPet.enabled === 'boolean') {
      base.pet.enabled = rawPet.enabled;
    }
    if (typeof rawPet.activePetId === 'string' && rawPet.activePetId.trim()) {
      base.pet.activePetId = rawPet.activePetId.trim().slice(0, 64);
    }
    if (
      rawPet.activePetSource === 'builtin_webm' ||
      rawPet.activePetSource === 'codex_sprite' ||
      rawPet.activePetSource === 'custom_media'
    ) {
      base.pet.activePetSource = rawPet.activePetSource;
    }
    if (base.pet.activePetId === BUILTIN_PET_ID) {
      base.pet.activePetSource = 'builtin_webm';
    }
    const rawSizePx =
      rawPet.sizePx !== undefined
        ? rawPet.sizePx
        : Number.isFinite(Number(rawPet.scale))
          ? Math.round((Number(rawPet.scale) / 100) * base.pet.sizePx)
          : base.pet.sizePx;
    base.pet.sizePx = clampNumber(
      rawSizePx,
      LIMITS.petSizePx.min,
      LIMITS.petSizePx.max,
      base.pet.sizePx
    );
    if (rawPet.position === 'left' || rawPet.position === 'center' || rawPet.position === 'right') {
      base.pet.position = rawPet.position;
    }
    base.pet.offsetX = clampNumber(
      rawPet.offsetX,
      LIMITS.petOffsetX.min,
      LIMITS.petOffsetX.max,
      base.pet.offsetX
    );
    base.pet.offsetY = clampNumber(
      rawPet.offsetY,
      LIMITS.petOffsetY.min,
      LIMITS.petOffsetY.max,
      base.pet.offsetY
    );
    const rawRate = Number(rawPet.playbackRate);
    if (Number.isFinite(rawRate)) {
      const clampedRate = Math.min(
        LIMITS.petPlaybackRate.max,
        Math.max(LIMITS.petPlaybackRate.min, rawRate)
      );
      base.pet.playbackRate = Math.round(clampedRate * 20) / 20;
    }
    if (typeof rawPet.flipX === 'boolean') {
      base.pet.flipX = rawPet.flipX;
    }
    if (typeof rawPet.doNotDisturb === 'boolean') {
      base.pet.doNotDisturb = rawPet.doNotDisturb;
    }
    if (typeof rawPet.soundEnabled === 'boolean') {
      base.pet.soundEnabled = rawPet.soundEnabled;
    }

    // 规范化 chatNav 区块（右侧极简长对话导航目录）
    const rawChatNav = raw.chatNav && typeof raw.chatNav === 'object' ? raw.chatNav : {};
    if (typeof rawChatNav.enabled === 'boolean') {
      base.chatNav.enabled = rawChatNav.enabled;
    }
    if (typeof rawChatNav.autoHideNarrow === 'boolean') {
      base.chatNav.autoHideNarrow = rawChatNav.autoHideNarrow;
    }

    return base;
  }

  /**
   * 格式化字节大小为人类可读文本
   * @param {number} bytes
   * @returns {string}
   */
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  /**
   * 剥离大体积 imageDataUrl，返回适合存入 ghb_config 的纯轻量配置对象
   * @param {ReturnType<typeof normalizeConfig>} config
   */
  function stripWallpaperData(config) {
    const normalized = normalizeConfig(config);
    const hasWp = Boolean(normalized.background.hasWallpaper || normalized.background.imageDataUrl);
    normalized.background.hasWallpaper = hasWp;
    normalized.background.imageDataUrl = '';
    return normalized;
  }

  GHB.Config = {
    STORAGE_KEY,
    CONFIG_STORAGE_KEY,
    WALLPAPER_STORAGE_KEY,
    CUSTOM_PETS_STORAGE_KEY,
    LEGACY_STORAGE_KEY,
    BUILTIN_PET_ID,
    PET_MAX_CUSTOM_COUNT,
    PET_MAX_MEDIA_BYTES,
    PET_MAX_SPRITE_BYTES,
    WALLPAPER_MAX_DIMENSION,
    WALLPAPER_DEFAULT_QUALITY,
    TARGET_WALLPAPER_BYTES,
    MAX_WALLPAPER_BYTES,
    EYE_CARE_PRESETS,
    EYE_CARE_GRADIENTS,
    FLOATING_CARD_PRESETS,
    FLOATING_CARD_WIDTHS,
    CARD_BORDER_STYLES,
    SIDEBAR_PRESETS,
    INPUT_BOX_STYLES,
    BORDER_COLOR_PRESETS,
    INPUT_FX_THEMES,
    EFFECT_TYPES,
    EFFECT_DENSITY_LABELS,
    PET_POSITIONS,
    PET_SIZE_PRESETS,
    PET_SPEED_PRESETS,
    PET_ANIMATIONS,
    PET_SOUNDS,
    DEFAULT_FAB_POSITION,
    LIMITS,
    PANEL_SECTIONS,
    DEFAULT_CONFIG,
    deepClone,
    clampNumber,
    normalizeHex,
    hexToRgb,
    mixHex,
    getHexLuminance,
    isDarkHex,
    normalizeConfig,
    stripWallpaperData,
    formatBytes
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
