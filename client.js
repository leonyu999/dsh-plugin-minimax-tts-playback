window.__ModuleLoader__.load({
  id: 'dsh-plugin-minimax-tts-playback',
  factory(require) {
    const React = require('react')
    // The host's Tooltip primitive: portals to the document body, flips to
    // stay on screen — the documented requirement for controls inside the
    // docked composer, and the same component the host action rows use.
    // The Settings* primitives and field specs (design D8) are what the
    // host settings pages themselves render; `settingsTextField` /
    // `settingsNumberField` describe a field to `SettingsFormModel`.
    const {
      Button,
      SettingsForm,
      SettingsFormModel,
      SettingsValueField,
      Tag,
      Tooltip,
      settingsNumberField,
      settingsTextField,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    // ---------------------------------------------------------------------------
    // Locale dictionaries. Keys are flat dotted strings, matching the framework
    // convention (see dsh-client-ui-message-feedback). Registered as the
    // 'minimax-tts' namespace; slot entries reference it via `locale`.
    // ---------------------------------------------------------------------------
    const zh = {
      'toggle.muted': '语音播报已静音，点击开启',
      'toggle.unmuted': '语音播报开启，点击静音',
      'replay.idle': '朗读这条回复',
      'replay.playing': '正在播放，点击停止',
      'error.bad-request': '请求无效，语音合成失败',
      'error.payload-too-large': '请求超出大小限制',
      'error.rate-limited': '请求过于频繁，请稍后再试',
      'error.no-api-key': '未配置 MiniMax API Key',
      'error.message-not-found': '找不到这条消息的文本',
      'error.session-not-live': '此会话不在当前进程中，无法朗读',
      'error.skipped-empty': '这条回复没有可朗读的文本',
      'error.skipped-not-live': '当前连接无法重播这条消息',
      'error.provider-error': '语音合成失败',
      'error.network': '网络错误，语音合成失败',
      'error.blocked': '浏览器阻止了自动播放，请再点一次',
      'error.generic': '语音合成失败',
      'settings.intro': '修改后保存，下一条播报即生效',
      'settings.voiceId': '音色',
      'settings.speed': '语速',
      'settings.vol': '音量',
      'settings.pitch': '音高',
      'settings.languageBoost': '语言增强（language_boost）',
      'settings.languageBoostHint': 'auto 由模型自动判断，或填写语言代码，例如 Chinese、English、Chinese,Yue',
      'settings.overridden': '已覆盖',
      'settings.reset': '重置',
      'settings.invalid': '输入无效，请检查后重试',
      'settings.invalidRange': '超出范围，请填写 {min}–{max}',
      'settings.customVoice': '当前：{id}（自定义）',
      'settings.save': '保存',
      'settings.saving': '保存中…',
      'settings.saveFailed': '本部署没有接受这些值，已保留供你修改',
      'settings.unavailable': '设置暂不可用',
      'settings.readOnly': '本部署的设置为只读',
    }
    const en = {
      'toggle.muted': 'Speech playback muted. Turn on',
      'toggle.unmuted': 'Speech playback on. Mute',
      'replay.idle': 'Read this reply aloud',
      'replay.playing': 'Playing. Click to stop',
      'error.bad-request': 'Speech synthesis failed: invalid request',
      'error.payload-too-large': 'Speech synthesis failed: request too large',
      'error.rate-limited': 'Too many requests. Try again shortly',
      'error.no-api-key': 'No MiniMax API key is configured',
      'error.message-not-found': 'No text found for this message',
      'error.session-not-live': 'Playback unavailable: this session is not live',
      'error.skipped-empty': 'Nothing speakable in this reply',
      'error.skipped-not-live': 'Playback unavailable: this message predates this connection',
      'error.provider-error': 'Speech synthesis failed',
      'error.network': 'Speech synthesis failed: network error',
      'error.blocked': 'The browser blocked autoplay. Click again',
      'error.generic': 'Speech synthesis failed',
      'settings.intro': 'Changes apply to the next spoken message once saved.',
      'settings.voiceId': 'Voice',
      'settings.speed': 'Speed',
      'settings.vol': 'Volume',
      'settings.pitch': 'Pitch',
      'settings.languageBoost': 'Language boost (language_boost)',
      'settings.languageBoostHint': 'auto detects the language, or enter a code such as Chinese, English, Chinese,Yue',
      'settings.overridden': 'Overridden',
      'settings.reset': 'Reset',
      'settings.invalid': 'Invalid input; please check and retry',
      'settings.invalidRange': 'Out of range; enter {min}–{max}',
      'settings.customVoice': 'Current: {id} (custom)',
      'settings.save': 'Save',
      'settings.saving': 'Saving…',
      'settings.saveFailed': 'The deployment did not accept these values; they were left for you to correct.',
      'settings.unavailable': 'Settings unavailable',
      'settings.readOnly': 'This deployment stores settings read-only.',
    }

    // ---------------------------------------------------------------------------
    // Official MiniMax system voices (design D6): one static snapshot of the
    // official System Voice ID List — 332 entries across 24 languages, kept
    // between the markers below so `test/voices.test.mjs` can extract and
    // JSON.parse the array. `voice_id` values keep their official case,
    // internal spaces, and parentheses verbatim; the list is ordered by the
    // official table numbering. Not requiring the MiniMax API: the dropdown
    // renders with or without a key.
    // (source: https://platform.minimax.io/docs/faq/system-voice-id)
    // minimax-system-voices:begin
    const VOICES = [
      { "voiceId": "English_expressive_narrator", "language": "English", "name": "Expressive Narrator" },
      { "voiceId": "English_radiant_girl", "language": "English", "name": "Radiant Girl" },
      { "voiceId": "English_magnetic_voiced_man", "language": "English", "name": "Magnetic-voiced Male" },
      { "voiceId": "English_compelling_lady1", "language": "English", "name": "Compelling Lady" },
      { "voiceId": "English_Aussie_Bloke", "language": "English", "name": "Aussie Bloke" },
      { "voiceId": "English_captivating_female1", "language": "English", "name": "Captivating Female" },
      { "voiceId": "English_Upbeat_Woman", "language": "English", "name": "Upbeat Woman" },
      { "voiceId": "English_Trustworth_Man", "language": "English", "name": "Trustworthy Man" },
      { "voiceId": "English_CalmWoman", "language": "English", "name": "Calm Woman" },
      { "voiceId": "English_UpsetGirl", "language": "English", "name": "Upset Girl" },
      { "voiceId": "English_Gentle-voiced_man", "language": "English", "name": "Gentle-voiced Man" },
      { "voiceId": "English_Whispering_girl", "language": "English", "name": "Whispering girl" },
      { "voiceId": "English_Diligent_Man", "language": "English", "name": "Diligent Man" },
      { "voiceId": "English_Graceful_Lady", "language": "English", "name": "Graceful Lady" },
      { "voiceId": "English_ReservedYoungMan", "language": "English", "name": "Reserved Young Man" },
      { "voiceId": "English_PlayfulGirl", "language": "English", "name": "Playful Girl" },
      { "voiceId": "English_ManWithDeepVoice", "language": "English", "name": "Man With Deep Voice" },
      { "voiceId": "English_MaturePartner", "language": "English", "name": "Mature Partner" },
      { "voiceId": "English_FriendlyPerson", "language": "English", "name": "Friendly Guy" },
      { "voiceId": "English_MatureBoss", "language": "English", "name": "Bossy Lady" },
      { "voiceId": "English_Debator", "language": "English", "name": "Male Debater" },
      { "voiceId": "English_LovelyGirl", "language": "English", "name": "Lovely Girl" },
      { "voiceId": "English_Steadymentor", "language": "English", "name": "Reliable Man" },
      { "voiceId": "English_Deep-VoicedGentleman", "language": "English", "name": "Deep-voiced Gentleman" },
      { "voiceId": "English_Wiselady", "language": "English", "name": "Wise Lady" },
      { "voiceId": "English_CaptivatingStoryteller", "language": "English", "name": "Captivating Storyteller" },
      { "voiceId": "English_DecentYoungMan", "language": "English", "name": "Decent Young Man" },
      { "voiceId": "English_SentimentalLady", "language": "English", "name": "Sentimental Lady" },
      { "voiceId": "English_ImposingManner", "language": "English", "name": "Imposing Queen" },
      { "voiceId": "English_SadTeen", "language": "English", "name": "Teen Boy" },
      { "voiceId": "English_PassionateWarrior", "language": "English", "name": "Passionate Warrior" },
      { "voiceId": "English_WiseScholar", "language": "English", "name": "Wise Scholar" },
      { "voiceId": "English_Soft-spokenGirl", "language": "English", "name": "Soft-Spoken Girl" },
      { "voiceId": "English_SereneWoman", "language": "English", "name": "Serene Woman" },
      { "voiceId": "English_ConfidentWoman", "language": "English", "name": "Confident Woman" },
      { "voiceId": "English_PatientMan", "language": "English", "name": "Patient Man" },
      { "voiceId": "English_Comedian", "language": "English", "name": "Comedian" },
      { "voiceId": "English_BossyLeader", "language": "English", "name": "Bossy Leader" },
      { "voiceId": "English_Strong-WilledBoy", "language": "English", "name": "Strong-Willed Boy" },
      { "voiceId": "English_StressedLady", "language": "English", "name": "Stressed Lady" },
      { "voiceId": "English_AssertiveQueen", "language": "English", "name": "Assertive Queen" },
      { "voiceId": "English_AnimeCharacter", "language": "English", "name": "Female Narrator" },
      { "voiceId": "English_Jovialman", "language": "English", "name": "Jovial Man" },
      { "voiceId": "English_WhimsicalGirl", "language": "English", "name": "Whimsical Girl" },
      { "voiceId": "English_Kind-heartedGirl", "language": "English", "name": "Kind-Hearted Girl" },
      { "voiceId": "Chinese (Mandarin)_Reliable_Executive", "language": "Chinese (Mandarin)", "name": "Reliable Executive" },
      { "voiceId": "Chinese (Mandarin)_News_Anchor", "language": "Chinese (Mandarin)", "name": "News Anchor" },
      { "voiceId": "Chinese (Mandarin)_Unrestrained_Young_Man", "language": "Chinese (Mandarin)", "name": "Unrestrained Young Man" },
      { "voiceId": "Chinese (Mandarin)_Mature_Woman", "language": "Chinese (Mandarin)", "name": "Mature Woman" },
      { "voiceId": "Arrogant_Miss", "language": "Chinese (Mandarin)", "name": "Arrogant Miss" },
      { "voiceId": "Robot_Armor", "language": "Chinese (Mandarin)", "name": "Robot Armor" },
      { "voiceId": "Chinese (Mandarin)_Kind-hearted_Antie", "language": "Chinese (Mandarin)", "name": "Kind-hearted Antie" },
      { "voiceId": "Chinese (Mandarin)_HK_Flight_Attendant", "language": "Chinese (Mandarin)", "name": "HK Flight Attendant" },
      { "voiceId": "Chinese (Mandarin)_Humorous_Elder", "language": "Chinese (Mandarin)", "name": "Humorous Elder" },
      { "voiceId": "Chinese (Mandarin)_Gentleman", "language": "Chinese (Mandarin)", "name": "Gentleman" },
      { "voiceId": "Chinese (Mandarin)_Warm_Bestie", "language": "Chinese (Mandarin)", "name": "Warm Bestie" },
      { "voiceId": "Chinese (Mandarin)_Stubborn_Friend", "language": "Chinese (Mandarin)", "name": "Stubborn Friend" },
      { "voiceId": "Chinese (Mandarin)_Sweet_Lady", "language": "Chinese (Mandarin)", "name": "Sweet Lady" },
      { "voiceId": "Chinese (Mandarin)_Southern_Young_Man", "language": "Chinese (Mandarin)", "name": "Southern Young Man" },
      { "voiceId": "Chinese (Mandarin)_Wise_Women", "language": "Chinese (Mandarin)", "name": "Wise Women" },
      { "voiceId": "Chinese (Mandarin)_Gentle_Youth", "language": "Chinese (Mandarin)", "name": "Gentle Youth" },
      { "voiceId": "Chinese (Mandarin)_Warm_Girl", "language": "Chinese (Mandarin)", "name": "Warm Girl" },
      { "voiceId": "Chinese (Mandarin)_Male_Announcer", "language": "Chinese (Mandarin)", "name": "Male Announcer" },
      { "voiceId": "Chinese (Mandarin)_Kind-hearted_Elder", "language": "Chinese (Mandarin)", "name": "Kind-hearted Elder" },
      { "voiceId": "Chinese (Mandarin)_Cute_Spirit", "language": "Chinese (Mandarin)", "name": "Cute Spirit" },
      { "voiceId": "Chinese (Mandarin)_Radio_Host", "language": "Chinese (Mandarin)", "name": "Radio Host" },
      { "voiceId": "Chinese (Mandarin)_Lyrical_Voice", "language": "Chinese (Mandarin)", "name": "Lyrical Voice" },
      { "voiceId": "Chinese (Mandarin)_Straightforward_Boy", "language": "Chinese (Mandarin)", "name": "Straightforward Boy" },
      { "voiceId": "Chinese (Mandarin)_Sincere_Adult", "language": "Chinese (Mandarin)", "name": "Sincere Adult" },
      { "voiceId": "Chinese (Mandarin)_Gentle_Senior", "language": "Chinese (Mandarin)", "name": "Gentle Senior" },
      { "voiceId": "Chinese (Mandarin)_Crisp_Girl", "language": "Chinese (Mandarin)", "name": "Crisp Girl" },
      { "voiceId": "Chinese (Mandarin)_Pure-hearted_Boy", "language": "Chinese (Mandarin)", "name": "Pure-hearted Boy" },
      { "voiceId": "Chinese (Mandarin)_Soft_Girl", "language": "Chinese (Mandarin)", "name": "Soft Girl" },
      { "voiceId": "Chinese (Mandarin)_IntellectualGirl", "language": "Chinese (Mandarin)", "name": "Intellectual Girl" },
      { "voiceId": "Chinese (Mandarin)_Warm_HeartedGirl", "language": "Chinese (Mandarin)", "name": "Warm-hearted Girl" },
      { "voiceId": "Chinese (Mandarin)_Laid_BackGirl", "language": "Chinese (Mandarin)", "name": "Laid-back Girl" },
      { "voiceId": "Chinese (Mandarin)_ExplorativeGirl", "language": "Chinese (Mandarin)", "name": "Explorative Girl" },
      { "voiceId": "Chinese (Mandarin)_Warm-HeartedAunt", "language": "Chinese (Mandarin)", "name": "Warm-hearted Aunt" },
      { "voiceId": "Chinese (Mandarin)_BashfulGirl", "language": "Chinese (Mandarin)", "name": "Bashful Girl" },
      { "voiceId": "Japanese_IntellectualSenior", "language": "Japanese", "name": "Intellectual Senior" },
      { "voiceId": "Japanese_DecisivePrincess", "language": "Japanese", "name": "Decisive Princess" },
      { "voiceId": "Japanese_LoyalKnight", "language": "Japanese", "name": "Loyal Knight" },
      { "voiceId": "Japanese_DominantMan", "language": "Japanese", "name": "Dominant Man" },
      { "voiceId": "Japanese_SeriousCommander", "language": "Japanese", "name": "Serious Commander" },
      { "voiceId": "Japanese_ColdQueen", "language": "Japanese", "name": "Cold Queen" },
      { "voiceId": "Japanese_DependableWoman", "language": "Japanese", "name": "Dependable Woman" },
      { "voiceId": "Japanese_GentleButler", "language": "Japanese", "name": "Gentle Butler" },
      { "voiceId": "Japanese_KindLady", "language": "Japanese", "name": "Kind Lady" },
      { "voiceId": "Japanese_CalmLady", "language": "Japanese", "name": "Calm Lady" },
      { "voiceId": "Japanese_OptimisticYouth", "language": "Japanese", "name": "Optimistic Youth" },
      { "voiceId": "Japanese_GenerousIzakayaOwner", "language": "Japanese", "name": "Generous Izakaya Owner" },
      { "voiceId": "Japanese_SportyStudent", "language": "Japanese", "name": "Sporty Student" },
      { "voiceId": "Japanese_InnocentBoy", "language": "Japanese", "name": "Innocent Boy" },
      { "voiceId": "Japanese_GracefulMaiden", "language": "Japanese", "name": "Graceful Maiden" },
      { "voiceId": "Cantonese_ProfessionalHost (F)", "language": "Cantonese", "name": "Professional Female Host" },
      { "voiceId": "Cantonese_GentleLady", "language": "Cantonese", "name": "Gentle Lady" },
      { "voiceId": "Cantonese_ProfessionalHost (M)", "language": "Cantonese", "name": "Professional Male Host" },
      { "voiceId": "Cantonese_PlayfulMan", "language": "Cantonese", "name": "Playful Man" },
      { "voiceId": "Cantonese_CuteGirl", "language": "Cantonese", "name": "Cute Girl" },
      { "voiceId": "Cantonese_KindWoman", "language": "Cantonese", "name": "Kind Woman" },
      { "voiceId": "Korean_AirheadedGirl", "language": "Korean", "name": "Airheaded Girl" },
      { "voiceId": "Korean_AthleticGirl", "language": "Korean", "name": "Athletic Girl" },
      { "voiceId": "Korean_AthleticStudent", "language": "Korean", "name": "Athletic Student" },
      { "voiceId": "Korean_BraveAdventurer", "language": "Korean", "name": "Brave Adventurer" },
      { "voiceId": "Korean_BraveFemaleWarrior", "language": "Korean", "name": "Brave Female Warrior" },
      { "voiceId": "Korean_BraveYouth", "language": "Korean", "name": "Brave Youth" },
      { "voiceId": "Korean_CalmGentleman", "language": "Korean", "name": "Calm Gentleman" },
      { "voiceId": "Korean_CalmLady", "language": "Korean", "name": "Calm Lady" },
      { "voiceId": "Korean_CaringWoman", "language": "Korean", "name": "Caring Woman" },
      { "voiceId": "Korean_CharmingElderSister", "language": "Korean", "name": "Charming Elder Sister" },
      { "voiceId": "Korean_CharmingSister", "language": "Korean", "name": "Charming Sister" },
      { "voiceId": "Korean_CheerfulBoyfriend", "language": "Korean", "name": "Cheerful Boyfriend" },
      { "voiceId": "Korean_CheerfulCoolJunior", "language": "Korean", "name": "Cheerful Cool Junior" },
      { "voiceId": "Korean_CheerfulLittleSister", "language": "Korean", "name": "Cheerful Little Sister" },
      { "voiceId": "Korean_ChildhoodFriendGirl", "language": "Korean", "name": "Childhood Friend Girl" },
      { "voiceId": "Korean_CockyGuy", "language": "Korean", "name": "Cocky Guy" },
      { "voiceId": "Korean_ColdGirl", "language": "Korean", "name": "Cold Girl" },
      { "voiceId": "Korean_ColdYoungMan", "language": "Korean", "name": "Cold Young Man" },
      { "voiceId": "Korean_ConfidentBoss", "language": "Korean", "name": "Confident Boss" },
      { "voiceId": "Korean_ConsiderateSenior", "language": "Korean", "name": "Considerate Senior" },
      { "voiceId": "Korean_DecisiveQueen", "language": "Korean", "name": "Decisive Queen" },
      { "voiceId": "Korean_DominantMan", "language": "Korean", "name": "Dominant Man" },
      { "voiceId": "Korean_ElegantPrincess", "language": "Korean", "name": "Elegant Princess" },
      { "voiceId": "Korean_EnchantingSister", "language": "Korean", "name": "Enchanting Sister" },
      { "voiceId": "Korean_EnthusiasticTeen", "language": "Korean", "name": "Enthusiastic Teen" },
      { "voiceId": "Korean_FriendlyBigSister", "language": "Korean", "name": "Friendly Big Sister" },
      { "voiceId": "Korean_GentleBoss", "language": "Korean", "name": "Gentle Boss" },
      { "voiceId": "Korean_GentleWoman", "language": "Korean", "name": "Gentle Woman" },
      { "voiceId": "Korean_HaughtyLady", "language": "Korean", "name": "Haughty Lady" },
      { "voiceId": "Korean_InnocentBoy", "language": "Korean", "name": "Innocent Boy" },
      { "voiceId": "Korean_IntellectualMan", "language": "Korean", "name": "Intellectual Man" },
      { "voiceId": "Korean_IntellectualSenior", "language": "Korean", "name": "Intellectual Senior" },
      { "voiceId": "Korean_LonelyWarrior", "language": "Korean", "name": "Lonely Warrior" },
      { "voiceId": "Korean_MatureLady", "language": "Korean", "name": "Mature Lady" },
      { "voiceId": "Korean_MysteriousGirl", "language": "Korean", "name": "Mysterious Girl" },
      { "voiceId": "Korean_OptimisticYouth", "language": "Korean", "name": "Optimistic Youth" },
      { "voiceId": "Korean_PlayboyCharmer", "language": "Korean", "name": "Playboy Charmer" },
      { "voiceId": "Korean_PossessiveMan", "language": "Korean", "name": "Possessive Man" },
      { "voiceId": "Korean_QuirkyGirl", "language": "Korean", "name": "Quirky Girl" },
      { "voiceId": "Korean_ReliableSister", "language": "Korean", "name": "Reliable Sister" },
      { "voiceId": "Korean_ReliableYouth", "language": "Korean", "name": "Reliable Youth" },
      { "voiceId": "Korean_SassyGirl", "language": "Korean", "name": "Sassy Girl" },
      { "voiceId": "Korean_ShyGirl", "language": "Korean", "name": "Shy Girl" },
      { "voiceId": "Korean_SoothingLady", "language": "Korean", "name": "Soothing Lady" },
      { "voiceId": "Korean_StrictBoss", "language": "Korean", "name": "Strict Boss" },
      { "voiceId": "Korean_SweetGirl", "language": "Korean", "name": "Sweet Girl" },
      { "voiceId": "Korean_ThoughtfulWoman", "language": "Korean", "name": "Thoughtful Woman" },
      { "voiceId": "Korean_WiseElf", "language": "Korean", "name": "Wise Elf" },
      { "voiceId": "Korean_WiseTeacher", "language": "Korean", "name": "Wise Teacher" },
      { "voiceId": "Spanish_SereneWoman", "language": "Spanish", "name": "Serene Woman" },
      { "voiceId": "Spanish_MaturePartner", "language": "Spanish", "name": "Mature Partner" },
      { "voiceId": "Spanish_CaptivatingStoryteller", "language": "Spanish", "name": "Captivating Storyteller" },
      { "voiceId": "Spanish_Narrator", "language": "Spanish", "name": "Narrator" },
      { "voiceId": "Spanish_WiseScholar", "language": "Spanish", "name": "Wise Scholar" },
      { "voiceId": "Spanish_Kind-heartedGirl", "language": "Spanish", "name": "Kind-hearted Girl" },
      { "voiceId": "Spanish_DeterminedManager", "language": "Spanish", "name": "Determined Manager" },
      { "voiceId": "Spanish_BossyLeader", "language": "Spanish", "name": "Bossy Leader" },
      { "voiceId": "Spanish_ReservedYoungMan", "language": "Spanish", "name": "Reserved Young Man" },
      { "voiceId": "Spanish_ConfidentWoman", "language": "Spanish", "name": "Confident Woman" },
      { "voiceId": "Spanish_ThoughtfulMan", "language": "Spanish", "name": "Thoughtful Man" },
      { "voiceId": "Spanish_Strong-WilledBoy", "language": "Spanish", "name": "Strong-willed Boy" },
      { "voiceId": "Spanish_SophisticatedLady", "language": "Spanish", "name": "Sophisticated Lady" },
      { "voiceId": "Spanish_RationalMan", "language": "Spanish", "name": "Rational Man" },
      { "voiceId": "Spanish_AnimeCharacter", "language": "Spanish", "name": "Anime Character" },
      { "voiceId": "Spanish_Deep-tonedMan", "language": "Spanish", "name": "Deep-toned Man" },
      { "voiceId": "Spanish_Fussyhostess", "language": "Spanish", "name": "Fussy hostess" },
      { "voiceId": "Spanish_SincereTeen", "language": "Spanish", "name": "Sincere Teen" },
      { "voiceId": "Spanish_FrankLady", "language": "Spanish", "name": "Frank Lady" },
      { "voiceId": "Spanish_Comedian", "language": "Spanish", "name": "Comedian" },
      { "voiceId": "Spanish_Debator", "language": "Spanish", "name": "Debator" },
      { "voiceId": "Spanish_ToughBoss", "language": "Spanish", "name": "Tough Boss" },
      { "voiceId": "Spanish_Wiselady", "language": "Spanish", "name": "Wise Lady" },
      { "voiceId": "Spanish_Steadymentor", "language": "Spanish", "name": "Steady Mentor" },
      { "voiceId": "Spanish_Jovialman", "language": "Spanish", "name": "Jovial Man" },
      { "voiceId": "Spanish_SantaClaus", "language": "Spanish", "name": "Santa Claus" },
      { "voiceId": "Spanish_Rudolph", "language": "Spanish", "name": "Rudolph" },
      { "voiceId": "Spanish_Intonategirl", "language": "Spanish", "name": "Intonate Girl" },
      { "voiceId": "Spanish_Arnold", "language": "Spanish", "name": "Arnold" },
      { "voiceId": "Spanish_Ghost", "language": "Spanish", "name": "Ghost" },
      { "voiceId": "Spanish_HumorousElder", "language": "Spanish", "name": "Humorous Elder" },
      { "voiceId": "Spanish_EnergeticBoy", "language": "Spanish", "name": "Energetic Boy" },
      { "voiceId": "Spanish_WhimsicalGirl", "language": "Spanish", "name": "Whimsical Girl" },
      { "voiceId": "Spanish_StrictBoss", "language": "Spanish", "name": "Strict Boss" },
      { "voiceId": "Spanish_ReliableMan", "language": "Spanish", "name": "Reliable Man" },
      { "voiceId": "Spanish_SereneElder", "language": "Spanish", "name": "Serene Elder" },
      { "voiceId": "Spanish_AngryMan", "language": "Spanish", "name": "Angry Man" },
      { "voiceId": "Spanish_AssertiveQueen", "language": "Spanish", "name": "Assertive Queen" },
      { "voiceId": "Spanish_CaringGirlfriend", "language": "Spanish", "name": "Caring Girlfriend" },
      { "voiceId": "Spanish_PowerfulSoldier", "language": "Spanish", "name": "Powerful Soldier" },
      { "voiceId": "Spanish_PassionateWarrior", "language": "Spanish", "name": "Passionate Warrior" },
      { "voiceId": "Spanish_ChattyGirl", "language": "Spanish", "name": "Chatty Girl" },
      { "voiceId": "Spanish_RomanticHusband", "language": "Spanish", "name": "Romantic Husband" },
      { "voiceId": "Spanish_CompellingGirl", "language": "Spanish", "name": "Compelling Girl" },
      { "voiceId": "Spanish_PowerfulVeteran", "language": "Spanish", "name": "Powerful Veteran" },
      { "voiceId": "Spanish_SensibleManager", "language": "Spanish", "name": "Sensible Manager" },
      { "voiceId": "Spanish_ThoughtfulLady", "language": "Spanish", "name": "Thoughtful Lady" },
      { "voiceId": "Portuguese_SentimentalLady", "language": "Portuguese", "name": "Sentimental Lady" },
      { "voiceId": "Portuguese_BossyLeader", "language": "Portuguese", "name": "Bossy Leader" },
      { "voiceId": "Portuguese_Wiselady", "language": "Portuguese", "name": "Wise lady" },
      { "voiceId": "Portuguese_Strong-WilledBoy", "language": "Portuguese", "name": "Strong-willed Boy" },
      { "voiceId": "Portuguese_Deep-VoicedGentleman", "language": "Portuguese", "name": "Deep-voiced Gentleman" },
      { "voiceId": "Portuguese_UpsetGirl", "language": "Portuguese", "name": "Upset Girl" },
      { "voiceId": "Portuguese_PassionateWarrior", "language": "Portuguese", "name": "Passionate Warrior" },
      { "voiceId": "Portuguese_AnimeCharacter", "language": "Portuguese", "name": "Anime Character" },
      { "voiceId": "Portuguese_ConfidentWoman", "language": "Portuguese", "name": "Confident Woman" },
      { "voiceId": "Portuguese_AngryMan", "language": "Portuguese", "name": "Angry Man" },
      { "voiceId": "Portuguese_CaptivatingStoryteller", "language": "Portuguese", "name": "Captivating Storyteller" },
      { "voiceId": "Portuguese_Godfather", "language": "Portuguese", "name": "Godfather" },
      { "voiceId": "Portuguese_ReservedYoungMan", "language": "Portuguese", "name": "Reserved Young Man" },
      { "voiceId": "Portuguese_SmartYoungGirl", "language": "Portuguese", "name": "Smart Young Girl" },
      { "voiceId": "Portuguese_Kind-heartedGirl", "language": "Portuguese", "name": "Kind-hearted Girl" },
      { "voiceId": "Portuguese_Pompouslady", "language": "Portuguese", "name": "Pompous lady" },
      { "voiceId": "Portuguese_Grinch", "language": "Portuguese", "name": "Grinch" },
      { "voiceId": "Portuguese_Debator", "language": "Portuguese", "name": "Debator" },
      { "voiceId": "Portuguese_SweetGirl", "language": "Portuguese", "name": "Sweet Girl" },
      { "voiceId": "Portuguese_AttractiveGirl", "language": "Portuguese", "name": "Attractive Girl" },
      { "voiceId": "Portuguese_ThoughtfulMan", "language": "Portuguese", "name": "Thoughtful Man" },
      { "voiceId": "Portuguese_PlayfulGirl", "language": "Portuguese", "name": "Playful Girl" },
      { "voiceId": "Portuguese_GorgeousLady", "language": "Portuguese", "name": "Gorgeous Lady" },
      { "voiceId": "Portuguese_LovelyLady", "language": "Portuguese", "name": "Lovely Lady" },
      { "voiceId": "Portuguese_SereneWoman", "language": "Portuguese", "name": "Serene Woman" },
      { "voiceId": "Portuguese_SadTeen", "language": "Portuguese", "name": "Sad Teen" },
      { "voiceId": "Portuguese_MaturePartner", "language": "Portuguese", "name": "Mature Partner" },
      { "voiceId": "Portuguese_Comedian", "language": "Portuguese", "name": "Comedian" },
      { "voiceId": "Portuguese_NaughtySchoolgirl", "language": "Portuguese", "name": "Naughty Schoolgirl" },
      { "voiceId": "Portuguese_Narrator", "language": "Portuguese", "name": "Narrator" },
      { "voiceId": "Portuguese_ToughBoss", "language": "Portuguese", "name": "Tough Boss" },
      { "voiceId": "Portuguese_Fussyhostess", "language": "Portuguese", "name": "Fussy hostess" },
      { "voiceId": "Portuguese_Dramatist", "language": "Portuguese", "name": "Dramatist" },
      { "voiceId": "Portuguese_Steadymentor", "language": "Portuguese", "name": "Steady Mentor" },
      { "voiceId": "Portuguese_Jovialman", "language": "Portuguese", "name": "Jovial Man" },
      { "voiceId": "Portuguese_CharmingQueen", "language": "Portuguese", "name": "Charming Queen" },
      { "voiceId": "Portuguese_SantaClaus", "language": "Portuguese", "name": "Santa Claus" },
      { "voiceId": "Portuguese_Rudolph", "language": "Portuguese", "name": "Rudolph" },
      { "voiceId": "Portuguese_Arnold", "language": "Portuguese", "name": "Arnold" },
      { "voiceId": "Portuguese_CharmingSanta", "language": "Portuguese", "name": "Charming Santa" },
      { "voiceId": "Portuguese_CharmingLady", "language": "Portuguese", "name": "Charming Lady" },
      { "voiceId": "Portuguese_Ghost", "language": "Portuguese", "name": "Ghost" },
      { "voiceId": "Portuguese_HumorousElder", "language": "Portuguese", "name": "Humorous Elder" },
      { "voiceId": "Portuguese_CalmLeader", "language": "Portuguese", "name": "Calm Leader" },
      { "voiceId": "Portuguese_GentleTeacher", "language": "Portuguese", "name": "Gentle Teacher" },
      { "voiceId": "Portuguese_EnergeticBoy", "language": "Portuguese", "name": "Energetic Boy" },
      { "voiceId": "Portuguese_ReliableMan", "language": "Portuguese", "name": "Reliable Man" },
      { "voiceId": "Portuguese_SereneElder", "language": "Portuguese", "name": "Serene Elder" },
      { "voiceId": "Portuguese_GrimReaper", "language": "Portuguese", "name": "Grim Reaper" },
      { "voiceId": "Portuguese_AssertiveQueen", "language": "Portuguese", "name": "Assertive Queen" },
      { "voiceId": "Portuguese_WhimsicalGirl", "language": "Portuguese", "name": "Whimsical Girl" },
      { "voiceId": "Portuguese_StressedLady", "language": "Portuguese", "name": "Stressed Lady" },
      { "voiceId": "Portuguese_FriendlyNeighbor", "language": "Portuguese", "name": "Friendly Neighbor" },
      { "voiceId": "Portuguese_CaringGirlfriend", "language": "Portuguese", "name": "Caring Girlfriend" },
      { "voiceId": "Portuguese_PowerfulSoldier", "language": "Portuguese", "name": "Powerful Soldier" },
      { "voiceId": "Portuguese_FascinatingBoy", "language": "Portuguese", "name": "Fascinating Boy" },
      { "voiceId": "Portuguese_RomanticHusband", "language": "Portuguese", "name": "Romantic Husband" },
      { "voiceId": "Portuguese_StrictBoss", "language": "Portuguese", "name": "Strict Boss" },
      { "voiceId": "Portuguese_InspiringLady", "language": "Portuguese", "name": "Inspiring Lady" },
      { "voiceId": "Portuguese_PlayfulSpirit", "language": "Portuguese", "name": "Playful Spirit" },
      { "voiceId": "Portuguese_ElegantGirl", "language": "Portuguese", "name": "Elegant Girl" },
      { "voiceId": "Portuguese_CompellingGirl", "language": "Portuguese", "name": "Compelling Girl" },
      { "voiceId": "Portuguese_PowerfulVeteran", "language": "Portuguese", "name": "Powerful Veteran" },
      { "voiceId": "Portuguese_SensibleManager", "language": "Portuguese", "name": "Sensible Manager" },
      { "voiceId": "Portuguese_ThoughtfulLady", "language": "Portuguese", "name": "Thoughtful Lady" },
      { "voiceId": "Portuguese_TheatricalActor", "language": "Portuguese", "name": "Theatrical Actor" },
      { "voiceId": "Portuguese_FragileBoy", "language": "Portuguese", "name": "Fragile Boy" },
      { "voiceId": "Portuguese_ChattyGirl", "language": "Portuguese", "name": "Chatty Girl" },
      { "voiceId": "Portuguese_Conscientiousinstructor", "language": "Portuguese", "name": "Conscientious Instructor" },
      { "voiceId": "Portuguese_RationalMan", "language": "Portuguese", "name": "Rational Man" },
      { "voiceId": "Portuguese_WiseScholar", "language": "Portuguese", "name": "Wise Scholar" },
      { "voiceId": "Portuguese_FrankLady", "language": "Portuguese", "name": "Frank Lady" },
      { "voiceId": "Portuguese_DeterminedManager", "language": "Portuguese", "name": "Determined Manager" },
      { "voiceId": "French_Male_Speech_New", "language": "French", "name": "Level-Headed Man" },
      { "voiceId": "French_Female_News Anchor", "language": "French", "name": "Patient Female Presenter" },
      { "voiceId": "French_CasualMan", "language": "French", "name": "Casual Man" },
      { "voiceId": "French_MovieLeadFemale", "language": "French", "name": "Movie Lead Female" },
      { "voiceId": "French_FemaleAnchor", "language": "French", "name": "Female Anchor" },
      { "voiceId": "French_MaleNarrator", "language": "French", "name": "Male Narrator" },
      { "voiceId": "Indonesian_SweetGirl", "language": "Indonesian", "name": "Sweet Girl" },
      { "voiceId": "Indonesian_ReservedYoungMan", "language": "Indonesian", "name": "Reserved Young Man" },
      { "voiceId": "Indonesian_CharmingGirl", "language": "Indonesian", "name": "Charming Girl" },
      { "voiceId": "Indonesian_CalmWoman", "language": "Indonesian", "name": "Calm Woman" },
      { "voiceId": "Indonesian_ConfidentWoman", "language": "Indonesian", "name": "Confident Woman" },
      { "voiceId": "Indonesian_CaringMan", "language": "Indonesian", "name": "Caring Man" },
      { "voiceId": "Indonesian_BossyLeader", "language": "Indonesian", "name": "Bossy Leader" },
      { "voiceId": "Indonesian_DeterminedBoy", "language": "Indonesian", "name": "Determined Boy" },
      { "voiceId": "Indonesian_GentleGirl", "language": "Indonesian", "name": "Gentle Girl" },
      { "voiceId": "German_FriendlyMan", "language": "German", "name": "Friendly Man" },
      { "voiceId": "German_SweetLady", "language": "German", "name": "Sweet Lady" },
      { "voiceId": "German_PlayfulMan", "language": "German", "name": "Playful Man" },
      { "voiceId": "Russian_HandsomeChildhoodFriend", "language": "Russian", "name": "Handsome Childhood Friend" },
      { "voiceId": "Russian_BrightHeroine", "language": "Russian", "name": "Bright Queen" },
      { "voiceId": "Russian_AmbitiousWoman", "language": "Russian", "name": "Ambitious Woman" },
      { "voiceId": "Russian_ReliableMan", "language": "Russian", "name": "Reliable Man" },
      { "voiceId": "Russian_CrazyQueen", "language": "Russian", "name": "Crazy Girl" },
      { "voiceId": "Russian_PessimisticGirl", "language": "Russian", "name": "Pessimistic Girl" },
      { "voiceId": "Russian_AttractiveGuy", "language": "Russian", "name": "Attractive Guy" },
      { "voiceId": "Russian_Bad-temperedBoy", "language": "Russian", "name": "Bad-tempered Boy" },
      { "voiceId": "Italian_BraveHeroine", "language": "Italian", "name": "Brave Heroine" },
      { "voiceId": "Italian_Narrator", "language": "Italian", "name": "Narrator" },
      { "voiceId": "Italian_WanderingSorcerer", "language": "Italian", "name": "Wandering Sorcerer" },
      { "voiceId": "Italian_DiligentLeader", "language": "Italian", "name": "Diligent Leader" },
      { "voiceId": "Dutch_kindhearted_girl", "language": "Dutch", "name": "Kind-hearted girl" },
      { "voiceId": "Dutch_bossy_leader", "language": "Dutch", "name": "Bossy leader" },
      { "voiceId": "Vietnamese_kindhearted_girl", "language": "Vietnamese", "name": "Kind-hearted girl" },
      { "voiceId": "Arabic_CalmWoman", "language": "Arabic", "name": "Calm Woman" },
      { "voiceId": "Arabic_FriendlyGuy", "language": "Arabic", "name": "Friendly Guy" },
      { "voiceId": "Turkish_CalmWoman", "language": "Turkish", "name": "Calm Woman" },
      { "voiceId": "Turkish_Trustworthyman", "language": "Turkish", "name": "Trustworthy man" },
      { "voiceId": "Ukrainian_CalmWoman", "language": "Ukrainian", "name": "Calm Woman" },
      { "voiceId": "Ukrainian_WiseScholar", "language": "Ukrainian", "name": "Wise Scholar" },
      { "voiceId": "Thai_male_1_sample8", "language": "Thai", "name": "Serene Man" },
      { "voiceId": "Thai_male_2_sample2", "language": "Thai", "name": "Friendly Man" },
      { "voiceId": "Thai_female_1_sample1", "language": "Thai", "name": "Confident Woman" },
      { "voiceId": "Thai_female_2_sample2", "language": "Thai", "name": "Energetic Woman" },
      { "voiceId": "Polish_male_1_sample4", "language": "Polish", "name": "Male Narrator" },
      { "voiceId": "Polish_male_2_sample3", "language": "Polish", "name": "Male Anchor" },
      { "voiceId": "Polish_female_1_sample1", "language": "Polish", "name": "Calm Woman" },
      { "voiceId": "Polish_female_2_sample3", "language": "Polish", "name": "Casual Woman" },
      { "voiceId": "Romanian_male_1_sample2", "language": "Romanian", "name": "Reliable Man" },
      { "voiceId": "Romanian_male_2_sample1", "language": "Romanian", "name": "Energetic Youth" },
      { "voiceId": "Romanian_female_1_sample4", "language": "Romanian", "name": "Optimistic Youth" },
      { "voiceId": "Romanian_female_2_sample1", "language": "Romanian", "name": "Gentle Woman" },
      { "voiceId": "greek_male_1a_v1", "language": "Greek", "name": "Thoughtful Mentor" },
      { "voiceId": "Greek_female_1_sample1", "language": "Greek", "name": "Gentle Lady" },
      { "voiceId": "Greek_female_2_sample3", "language": "Greek", "name": "Girl Next Door" },
      { "voiceId": "czech_male_1_v1", "language": "Czech", "name": "Assured Presenter" },
      { "voiceId": "czech_female_5_v7", "language": "Czech", "name": "Steadfast Narrator" },
      { "voiceId": "czech_female_2_v2", "language": "Czech", "name": "Elegant Lady" },
      { "voiceId": "finnish_male_3_v1", "language": "Finnish", "name": "Upbeat Man" },
      { "voiceId": "finnish_male_1_v2", "language": "Finnish", "name": "Friendly Boy" },
      { "voiceId": "finnish_female_4_v1", "language": "Finnish", "name": "Assetive Woman" },
      { "voiceId": "hindi_male_1_v2", "language": "Hindi", "name": "Trustworthy Advisor" },
      { "voiceId": "hindi_female_2_v1", "language": "Hindi", "name": "Tranquil Woman" },
      { "voiceId": "hindi_female_1_v2", "language": "Hindi", "name": "News Anchor" }
    ]
    // minimax-system-voices:end

    // ---------------------------------------------------------------------------
    // Pure views over VOICES plus the numeric parse rule the settings form
    // shares with the host schema (design D5). VOICE_RANGES mirrors the
    // min/max declared on `Config` in index.js (speed 0.5–2, vol 0–10,
    // pitch −12–12 in steps of 1) — keep the two in sync when editing.
    // minimax-voices-helpers:begin
    const VOICE_RANGES = {
      speed: { min: 0.5, max: 2 },
      vol: { min: 0, max: 10 },
      pitch: { min: -12, max: 12, integer: true },
    }

    /** Group voices by language: `Chinese (Mandarin)` first, the rest in first-appearance order. */
    function groupVoices(voices) {
      const groups = new Map()
      for (const voice of voices) {
        if (!groups.has(voice.language)) groups.set(voice.language, [])
        groups.get(voice.language).push(voice)
      }
      const first = groups.get('Chinese (Mandarin)')
      const rest = [...groups.entries()].filter(([language]) => language !== 'Chinese (Mandarin)')
      return [
        ...(first === undefined ? [] : [{ language: 'Chinese (Mandarin)', voices: first }]),
        ...rest.map(([language, entries]) => ({ language, voices: entries })),
      ]
    }

    /** Whether `id` names one of the built-in official voices. */
    function isKnownVoice(voices, id) {
      return voices.some(voice => voice.voiceId === id)
    }

    /**
     * Parse one bounded numeric field: trimmed finite number within
     * [min, max] (whole number when `integer`), else `undefined` — the
     * field-spec invalid marker. Empty input never reaches here: the
     * numeric field specs answer `{ kind: 'clear' }` first.
     */
    function parseBoundedNumber(text, { min, max, integer }) {
      const value = Number(text.trim())
      if (!Number.isFinite(value) || value < min || value > max) return undefined
      if (integer === true && !Number.isInteger(value)) return undefined
      return value
    }
    // minimax-voices-helpers:end

    /** The dropdown's group view, computed once — the voice list never changes at runtime. */
    const VOICE_GROUPS = groupVoices(VOICES)

    /** The labels `SettingsForm` renders in its save row and status paragraphs. */
    function formLabels(t) {
      return {
        unavailable: t('settings.unavailable'),
        readOnly: t('settings.readOnly'),
        saveFailed: t('settings.saveFailed'),
        save: t('settings.save'),
        saving: t('settings.saving'),
      }
    }

    /** One bounded numeric field: the host range, invalid message included. */
    function numericFieldProps(id, state, t, field, label) {
      return {
        id,
        label,
        numeric: true,
        ...state,
        overriddenLabel: t('settings.overridden'),
        resetLabel: t('settings.reset'),
        invalidLabel: t('settings.invalidRange', { min: VOICE_RANGES[field].min, max: VOICE_RANGES[field].max }),
      }
    }

    // ---------------------------------------------------------------------------
    // VoiceSettingsForm — the plugin-page voice settings block
    // (plugins.bundle.config, design D3/D4). State comes from the shared
    // SettingsFormModel bound in apply; hooks entries arrive as `use<Name>`
    // selector hooks, so this component reads the form through `useState`
    // (the slot framework's prop name for the hooks key 'state' — React's
    // own useState stays reachable as React.useState in this module).
    // ---------------------------------------------------------------------------
    function VoiceSettingsForm(props) {
      const { t, edit, resetField, save, discard } = props
      const voiceId = React.useId()
      const state = props.useState(value => value)
      const disabled = !state.writable || state.saving
      // The current value is not one of the built-in voices (a cloned voice,
      // or a MiniMax voice newer than this list): pin it as a leading custom
      // option rather than silently rewriting it (spec: 自定义值兜底).
      const customVoice = !isKnownVoice(VOICES, state.voiceId.text) && state.voiceId.text !== ''
      return h(SettingsForm, { labels: formLabels(t), state, onSave: save, onDiscard: discard },
        h('p', { className: 'minimax-tts-settings-hint' }, t('settings.intro')),
        h('div', { className: 'minimax-tts-settings-field' },
          h('div', { className: 'minimax-tts-settings-head' },
            h('label', { className: 'minimax-tts-settings-label', htmlFor: voiceId }, t('settings.voiceId')),
            state.voiceId.overridden && h('span', { className: 'minimax-tts-settings-badges' },
              h(Tag, { tone: 'neutral' }, t('settings.overridden')),
              h(Button, {
                size: 'sm',
                variant: 'ghost',
                className: 'minimax-tts-settings-reset',
                disabled,
                onClick: () => { resetField('voiceId') },
              }, t('settings.reset')),
            ),
          ),
          h('select', {
            id: voiceId,
            className: 'minimax-tts-settings-select',
            value: state.voiceId.text,
            disabled,
            'aria-invalid': state.voiceId.invalid || undefined,
            onChange: (event) => { edit('voiceId', event.target.value) },
          },
            customVoice && h('option', { value: state.voiceId.text }, t('settings.customVoice', { id: state.voiceId.text })),
            VOICE_GROUPS.map(group => h('optgroup', { key: group.language, label: group.language },
              group.voices.map(voice => h('option', { key: voice.voiceId, value: voice.voiceId }, voice.name)),
            )),
          ),
          state.voiceId.invalid && h('p', { className: 'minimax-tts-settings-invalid', role: 'status' }, t('settings.invalid')),
        ),
        h(SettingsValueField, {
          ...numericFieldProps(React.useId(), state.speed, t, 'speed', t('settings.speed')),
          disabled,
          onEdit: (value) => { edit('speed', value) },
          onReset: () => { resetField('speed') },
        }),
        h(SettingsValueField, {
          ...numericFieldProps(React.useId(), state.vol, t, 'vol', t('settings.vol')),
          disabled,
          onEdit: (value) => { edit('vol', value) },
          onReset: () => { resetField('vol') },
        }),
        h(SettingsValueField, {
          ...numericFieldProps(React.useId(), state.pitch, t, 'pitch', t('settings.pitch')),
          disabled,
          onEdit: (value) => { edit('pitch', value) },
          onReset: () => { resetField('pitch') },
        }),
        h(SettingsValueField, {
          id: React.useId(),
          label: t('settings.languageBoost'),
          hint: t('settings.languageBoostHint'),
          ...state.languageBoost,
          overriddenLabel: t('settings.overridden'),
          resetLabel: t('settings.reset'),
          invalidLabel: t('settings.invalid'),
          disabled,
          onEdit: (value) => { edit('languageBoost', value) },
          onReset: () => { resetField('languageBoost') },
        }),
      )
    }

    // ---------------------------------------------------------------------------
    // Muted state (design D5): `localStorage['minimax-tts.muted']`, '1' by
    // default; the `storage` event syncs other tabs. Read failures (private
    // mode) fall back to muted.
    // ---------------------------------------------------------------------------
    const MUTED_KEY = 'minimax-tts.muted'
    let muted = readMuted()
    const mutedListeners = new Set()

    function readMuted() {
      try {
        const value = localStorage.getItem(MUTED_KEY)
        if (value === '0') return false
        if (value === '1') return true
      } catch {}
      return true
    }

    function isMuted() {
      return muted
    }

    function setMuted(next) {
      muted = next
      try {
        localStorage.setItem(MUTED_KEY, next ? '1' : '0')
      } catch {}
      emitMuted()
    }

    function emitMuted() {
      for (const listener of mutedListeners) listener(muted)
    }

    /** Subscribe to muted-state changes, including the cross-tab `storage` mirror. */
    function subscribeMuted(listener) {
      mutedListeners.add(listener)
      listener(muted)
      return () => mutedListeners.delete(listener)
    }

    /** Window `storage` mirror; apply registers it under ctx.effect with this disposer. */
    function observeStorageEvents() {
      const onStorage = (event) => {
        if (event.key !== MUTED_KEY) return
        const next = event.newValue === '0' ? false : true
        if (next !== muted) {
          muted = next
          emitMuted()
        }
      }
      window.addEventListener('storage', onStorage)
      return () => window.removeEventListener('storage', onStorage)
    }

    // ---------------------------------------------------------------------------
    // Player singleton (design D10): at most one audio plays; a new play stops
    // the old element first. Buttons subscribe per message id for the playing
    // state, and for load errors to retry once with `fresh: true`.
    // ---------------------------------------------------------------------------
    const player = (() => {
      let audio = null
      let playingId = null
      const playingListeners = new Map() // id → Set<cb(playing)>
      const errorListeners = new Map() // id → Set<cb()>

      function emit() {
        for (const [id, listeners] of playingListeners) {
          for (const cb of listeners) cb(id === playingId)
        }
      }

      function stop() {
        if (audio !== null) {
          audio.pause()
          audio.src = ''
          audio = null
        }
        playingId = null
        emit()
      }

      function play(url, id) {
        stop()
        const element = new Audio(url)
        audio = element
        playingId = id
        emit()
        element.onerror = () => {
          if (audio !== element) return
          audio = null
          playingId = null
          emit()
          for (const cb of errorListeners.get(id) ?? []) cb()
        }
        const playing = element.play()
        if (playing !== undefined) {
          playing.catch(() => {
            // Autoplay policy refused; surface `blocked` to the button. The
            // user already sees the idle button, so a click replays.
            if (audio !== element) return
            audio = null
            playingId = null
            emit()
            for (const cb of errorListeners.get(id) ?? []) cb('blocked')
          })
        }
      }

      return {
        play,
        stop,
        get playingId() {
          return playingId
        },
        subscribe(id, cb) {
          let listeners = playingListeners.get(id)
          if (listeners === undefined) {
            listeners = new Set()
            playingListeners.set(id, listeners)
          }
          listeners.add(cb)
          cb(id === playingId)
          return () => {
            listeners.delete(cb)
            if (listeners.size === 0) playingListeners.delete(id)
          }
        },
        subscribeError(id, cb) {
          let listeners = errorListeners.get(id)
          if (listeners === undefined) {
            listeners = new Set()
            errorListeners.set(id, listeners)
          }
          listeners.add(cb)
          return () => {
            listeners.delete(cb)
            if (listeners.size === 0) errorListeners.delete(id)
          }
        },
      }
    })()

    // ---------------------------------------------------------------------------
    // Auto-trigger (design D4): message ids mount-collected in one macrotask
    // are judged in one microtask — exactly one mounting message, unmuted,
    // visible tab, past the 3 s activation grace, and never seen before.
    // ---------------------------------------------------------------------------
    const activatedAt = Date.now()
    const seen = new Set()
    let autoQueue = []
    let autoScheduled = false

    function enqueueAuto(messageId, attempt) {
      autoQueue.push({ messageId, attempt })
      if (autoScheduled) return
      autoScheduled = true
      Promise.resolve().then(() => {
        autoScheduled = false
        const batch = autoQueue
        autoQueue = []
        if (batch.length !== 1) return // page load, session switch, pagination
        const entry = batch[0]
        if (isMuted()) return
        if (document.visibilityState !== 'visible') return
        if (Date.now() - activatedAt <= 3000) return
        if (seen.has(entry.messageId)) return
        seen.add(entry.messageId)
        entry.attempt(true, false)
      })
    }

    // ---------------------------------------------------------------------------
    // Styles: classes carry the `mtt-` prefix (composer/chat controls) or the
    // `minimax-tts-settings-` prefix (plugin-page voice form) for collision
    // safety and reference only `--dsw-alias-*` / `--dsw-radius-*` /
    // `--dsw-focus-ring-*` / `--dsh-content-font-delta` tokens, the same
    // aliases the host rows use. No ancestor scope: the rules must match
    // elements anywhere they render.
    // ---------------------------------------------------------------------------
    const STYLES = `
.mtt-iconbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(28px + var(--dsh-content-font-delta, 0px));
  height: calc(28px + var(--dsh-content-font-delta, 0px));
  padding: 6px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.mtt-iconbtn svg {
  width: calc(15px + var(--dsh-content-font-delta, 0px));
  height: calc(15px + var(--dsh-content-font-delta, 0px));
}
@media (hover: hover) {
  .mtt-iconbtn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
}
.mtt-iconbtn:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.mtt-iconbtn[data-active] { color: var(--dsw-alias-state-business-primary); }
.mtt-playing svg { animation: mtt-pulse 1.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .mtt-playing svg { animation: none; }
}
@keyframes mtt-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.55; } }
.mtt-failure {
  padding-left: 4px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 13px;
  line-height: 20px;
}
/* Plugin-page voice settings block (plugins.bundle.config). The custom
   voice-select row mirrors the host SettingsValueField anatomy with the
   plugin's own minimax-tts-settings- prefix; the select's height, border,
   radius, and background match the primitive's 34px input exactly. */
.minimax-tts-settings-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 0;
}
.minimax-tts-settings-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.minimax-tts-settings-labelGroup {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
}
.minimax-tts-settings-label {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.minimax-tts-settings-badges {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.minimax-tts-settings-reset {
  height: auto;
  padding: 0;
  border-radius: 0;
  background: none;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}
.minimax-tts-settings-reset:hover:not(:disabled),
.minimax-tts-settings-reset:active:not(:disabled) {
  background: none;
  color: var(--dsw-alias-label-primary);
}
.minimax-tts-settings-select {
  height: 34px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.minimax-tts-settings-select:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-state-business-primary);
}
.minimax-tts-settings-select:disabled {
  color: var(--dsw-alias-label-tertiary);
  cursor: default;
}
.minimax-tts-settings-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.minimax-tts-settings-invalid {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-state-error-primary);
}
`

    // Speaker glyph: filled horn; waves when audible, a slash when muted.
    function speakerSvg(muted) {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          'aria-hidden': true,
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 1.8,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        },
        h('path', { d: 'M4 9.5v5h3l4.5 4v-13l-4.5 4z', fill: 'currentColor', stroke: 'none' }),
        ...(muted
          ? [
              h('line', { x1: 16, y1: 9.5, x2: 21, y2: 14.5 }),
              h('line', { x1: 21, y1: 9.5, x2: 16, y2: 14.5 }),
            ]
          : [
              h('path', { d: 'M15.5 9.2a4.2 4.2 0 0 1 0 5.6' }),
              h('path', { d: 'M18 7a7.5 7.5 0 0 1 0 10' }),
            ]),
      )
    }

    function withTip(label, control, side) {
      return h(Tooltip, { label, side, portal: true, delayMs: 400 }, control)
    }

    // ---------------------------------------------------------------------------
    // MuteToggle — the composer toolbar entry (conversation.input.left).
    // ---------------------------------------------------------------------------
    function MuteToggle({ t }) {
      const [muted, setMutedState] = React.useState(isMuted())
      React.useEffect(() => subscribeMuted(next => setMutedState(next)), [])
      const label = muted ? t('toggle.muted') : t('toggle.unmuted')
      return withTip(
        label,
        h('button', {
          type: 'button',
          className: 'mtt-iconbtn',
          'aria-pressed': !muted ? 'true' : 'false',
          'aria-label': label,
          'data-active': !muted || undefined,
          onClick: () => {
            const next = !isMuted()
            setMuted(next)
            if (next) player.stop() // muting stops whatever is playing
          },
        }, speakerSvg(muted)),
        'top',
      )
    }

    // ---------------------------------------------------------------------------
    // ReplayButton — the assistant-actions entry (conversation.chat.assistant-
    // actions). Idle click speaks explicitly (mute has no say); while playing
    // or with a synthesis in flight, the same button stops/cancels (design D3
    // of fix-tts-concurrent-replay-billing). Load errors retry once with
    // `fresh: true`.
    // ---------------------------------------------------------------------------
    function ReplayButton({ messageId, speak, player: audio, t }) {
      const [playing, setPlaying] = React.useState(false)
      const [pending, setPending] = React.useState(false) // request in flight, audio not started yet
      const [error, setError] = React.useState(null)
      const alive = React.useRef(true)
      const retried = React.useRef(false)
      const errorTimer = React.useRef(null)
      const pendingRef = React.useRef(false) // synchronous in-flight guard: renders lag behind two rapid clicks
      const seqRef = React.useRef(0) // latest issued request; an outcome applies only while its seq is still the latest

      React.useEffect(() => () => {
        alive.current = false
        if (errorTimer.current !== null) window.clearTimeout(errorTimer.current)
      }, [])

      React.useEffect(() => audio.subscribe(messageId, value => {
        if (alive.current) setPlaying(value)
      }), [audio, messageId])

      const showError = React.useCallback(code => {
        if (!alive.current) return
        const key = `error.${code}`
        const known = key in zh || key in en
        setError(known ? t(key) : t('error.generic'))
        if (errorTimer.current !== null) window.clearTimeout(errorTimer.current)
        errorTimer.current = window.setTimeout(() => {
          errorTimer.current = null
          if (alive.current) setError(null)
        }, 4000)
      }, [t])

      const request = React.useCallback((auto, fresh) => {
        // Already in flight: the click path turns a busy button into a cancel,
        // so this guard only backstops double entry in one event turn.
        if (pendingRef.current) return
        setError(null)
        // Each request carries a sequence number; only the latest one may
        // apply its outcome. A cancel advances the counter, so a cancelled
        // request that settles later — even after a re-click issued a newer
        // request — is dropped whole: no play, no error, no state writes.
        const seq = ++seqRef.current
        pendingRef.current = true
        setPending(true)
        Promise.resolve(speak(messageId, auto, fresh)).then(result => {
          if (!alive.current) return
          // Cancelled while in flight: drop the outcome — no play, no error.
          // The host still finishes and caches the synthesis, so the next
          // click replays from cache without a second bill.
          if (seq !== seqRef.current) return
          pendingRef.current = false
          setPending(false)
          if (result && result.ok) {
            audio.play(result.url, messageId)
            return
          }
          const code = result && typeof result.code === 'string' ? result.code : 'network'
          // Auto requests stay silent about their designed skips.
          const silentForAuto = code === 'skipped-empty' || code === 'skipped-not-live' || code === 'session-not-live'
          if (!(auto && silentForAuto)) showError(code)
        }).catch(() => {
          if (!alive.current) return
          if (seq !== seqRef.current) return
          pendingRef.current = false
          setPending(false)
          if (!auto) showError('network')
        })
      }, [audio, messageId, showError, speak])

      // A dead audio link retries once with `fresh: true` (design D3).
      React.useEffect(() => audio.subscribeError(messageId, reason => {
        if (!alive.current) return
        if (reason === 'blocked') {
          showError('blocked')
          return
        }
        if (retried.current) {
          showError('provider-error')
          return
        }
        retried.current = true
        request(false, true)
      }), [audio, messageId, request, showError])

      // Auto-trigger registration (design D4's browser-side gates).
      React.useEffect(() => {
        enqueueAuto(messageId, (auto, fresh) => {
          if (alive.current) request(auto, fresh)
        })
      }, [messageId, request])

      // In flight reads as "playing" (same pulse, same accessible name): to
      // the user both mean "this is about to speak — click to stop/cancel".
      const busy = playing || pending
      const label = busy ? t('replay.playing') : t('replay.idle')
      return h(
        'span',
        { className: 'mtt-replay' },
        withTip(
          label,
          h('button', {
            type: 'button',
            className: `mtt-iconbtn${busy ? ' mtt-playing' : ''}`,
            'aria-label': label,
            'aria-pressed': busy ? 'true' : 'false',
            onClick: () => {
              if (busy) {
                // Stop playback, or cancel an in-flight synthesis; failure to
                // reset here would strand the button in the playing look.
                // Advancing the sequence is the cancel: the in-flight request
                // no longer carries the latest number, so its outcome is dropped.
                seqRef.current++
                audio.stop()
                pendingRef.current = false
                setPending(false)
              } else {
                request(false, false)
              }
            },
          }, speakerSvg(false)),
          'bottom',
        ),
        error !== null && h('span', { className: 'mtt-failure', role: 'status' }, error),
      )
    }

    return {
      // configForms (design D8) is the settings transport's browser face:
      // the shared describe mirror and this plugin's patch writes ride on it.
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('minimax-tts', { zh, en }), 'minimax-tts: dictionaries')

        ctx.effect(() => {
          const styleEl = document.createElement('style')
          styleEl.className = 'minimax-tts-styles'
          styleEl.textContent = STYLES
          document.head.appendChild(styleEl)
          return () => styleEl.remove()
        }, 'minimax-tts: styles')

        ctx.effect(() => observeStorageEvents(), 'minimax-tts: cross-tab muted sync')

        // Composer toolbar toggle. The comparator ranks list entries ascending
        // by order; 50 places the toggle after other plugins' entries in the
        // left cluster (the framework's own composer controls are siblings of
        // the slot, not competing entries).
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'minimax-tts-toggle',
          order: 50,
          locale: 'minimax-tts',
        }, MuteToggle))

        // Per-message replay control; the injected face carries the speak verb
        // bound to the owning session and the shared player.
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'minimax-tts-replay',
          order: 20,
          locale: 'minimax-tts',
          inject: (sessionId) => ({
            // The message id arrives per call from the owning button; the face
            // binds only the session.
            speak: (messageId, auto, fresh) => fetch('/plugins/minimax-tts/speak', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId, messageId, auto: Boolean(auto), fresh: fresh === true }),
              credentials: 'same-origin',
            }).then(response => response.json()),
            player,
          }),
        }, ReplayButton))

        // Plugin-page voice settings (design D3): the form model stages edits
        // against the host settings mirror and writes them on save. Field
        // specs mirror index.js's Schema constraints (design D5): text fields
        // trim with empty → clear; the numeric fields gain the bounded parse
        // (out-of-range → invalid) and keep empty → clear.
        const voiceSpecs = [
          { ...settingsTextField('voiceId') },
          ...['speed', 'vol', 'pitch'].map(field => ({
            ...settingsNumberField(field),
            parse: (text) => {
              const trimmed = text.trim()
              if (trimmed === '') return { kind: 'clear' }
              const value = parseBoundedNumber(trimmed, VOICE_RANGES[field])
              return value === undefined ? undefined : { kind: 'set', value }
            },
          })),
          { ...settingsTextField('languageBoost') },
        ]
        // This namespace must equal the row id in cordis.patch.yml: the host
        // serves settings per composed row id, and a mismatch would surface
        // as the form's "settings unavailable" state rather than an error.
        const scope = ctx.configForms.get('minimax-tts-playback')
        const model = new SettingsFormModel(scope, voiceSpecs)
        ctx.effect(() => () => model.dispose(), 'minimax-tts: settings form model')
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-plugin-minimax-tts-playback',
          locale: 'minimax-tts',
          inject: () => ({
            hooks: {
              state: model.bind(() => ({
                ...model.shell(),
                voiceId: model.field('voiceId'),
                speed: model.field('speed'),
                vol: model.field('vol'),
                pitch: model.field('pitch'),
                languageBoost: model.field('languageBoost'),
              })),
            },
            ...model.actions(),
          }),
        }, VoiceSettingsForm))
      },
    }
  },
})
