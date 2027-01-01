// Curated sticker IDs and their actual cells in the shared 6×6 motion.png.
const pose = (id, label, column, row) => ({
  id,
  label,
  position: `${column * 20}% ${row * 20}%`,
});

export const TIANGONG_POOLS = {
  idle: [
    pose(0, '安静待机', 0, 0),
    pose(1, '开心', 1, 0),
    pose(12, '吃瓜', 2, 0),
  ],
  thinking: [
    pose(5, '托腮思考', 3, 1),
    pose(21, '翻资料', 0, 1),
    pose(18, '拿放大镜排查', 4, 2),
  ],
  working: [
    pose(14, '写代码', 0, 2),
    pose(13, '记笔记', 2, 1),
    pose(19, '维修', 2, 2),
  ],
  waiting: [
    pose(0, '安静等待', 0, 0),
    pose(24, '捧杯等待', 5, 3),
  ],
  success: [
    pose(23, '完成确认', 0, 4),
    pose(10, '点赞', 1, 4),
    pose(2, '开心庆祝', 5, 0),
  ],
  error: [
    pose(20, '电脑报错', 0, 5),
    pose(6, '有点生气', 1, 5),
    pose(16, '晕头转向', 4, 3),
  ],
  sleep: [pose(17, '打盹', 4, 0)],
  touch: [pose(11, '抱抱', 3, 0), pose(1, '开心', 1, 0)],
};

export const TIANGONG_EXCLUDED = [
  { id: 3, label: '暴怒', reason: '情绪太激烈，不适合日常轮换' },
  { id: 4, label: '突然惊讶', reason: '更像突发事件，不像持续等待' },
  { id: 7, label: '低落', reason: '容易让普通报错显得过于沮丧' },
  { id: 8, label: '大哭', reason: '表情太强，不适合低频陪伴' },
  { id: 9, label: '探头', reason: '动作和构图不够明确' },
  { id: 15, label: '困惑', reason: '与思考组重叠，保留更明确的托腮和翻资料' },
  { id: 22, label: '灵感举手', reason: '更像想到点子，不作为常规待机' },
  { id: 25, label: '抱设备冲刺', reason: '全身跑动太跳，不适合安静工作' },
  { id: 26, label: '抡锤', reason: '动作过于激烈，不放进常规随机池' },
];
