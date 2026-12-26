const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 只读状态
  state: () => ipcRenderer.invoke('app:state'),
  saveCfg: cfg => ipcRenderer.invoke('cfg:save', cfg),

  // 主题
  setTheme: t => ipcRenderer.send('theme:set', t),

  // 任务
  start: opts => ipcRenderer.send('run:start', opts),
  stop: () => ipcRenderer.send('run:stop'),
  closeBrowser: () => ipcRenderer.invoke('browser:close'),
  quit: () => ipcRenderer.send('app:quit'),

  // 文件
  openDir: () => ipcRenderer.invoke('app:openDir'),
  openPath: p => ipcRenderer.invoke('app:openPath', p),
  readReport: f => ipcRenderer.invoke('report:read', f),

  // 历史任务
  tasks: () => ipcRenderer.invoke('task:list'),
  getTask: id => ipcRenderer.invoke('task:get', id),
  deleteTask: id => ipcRenderer.invoke('task:delete', id),

  // 智能体（知识库 / AI 自动回复）
  agentState: () => ipcRenderer.invoke('agent:state'),
  agentKb: () => ipcRenderer.invoke('agent:kb'),
  agentKbSave: p => ipcRenderer.invoke('agent:kbSave', p),
  agentKbReset: k => ipcRenderer.invoke('agent:kbReset', k),
  agentCfgSave: p => ipcRenderer.invoke('agent:cfgSave', p),
  agentTest: () => ipcRenderer.invoke('agent:test'),
  agentTry: t => ipcRenderer.invoke('agent:try', t),
  agentStart: () => ipcRenderer.invoke('agent:start'),
  agentStop: () => ipcRenderer.invoke('agent:stop'),
  agentScan: () => ipcRenderer.invoke('agent:scan'),
  agentDiag: () => ipcRenderer.invoke('agent:diag'),
  agentPendingSend: (id, text) => ipcRenderer.invoke('agent:pendingSend', id, text),
  agentPendingReply: (id, idea) => ipcRenderer.invoke('agent:pendingReply', id, idea),
  agentPendingDismiss: id => ipcRenderer.invoke('agent:pendingDismiss', id),
  agentLearnNow: force => ipcRenderer.invoke('agent:learnNow', force),
  agentMemoryList: () => ipcRenderer.invoke('agent:memoryList'),
  agentMemoryAdd: text => ipcRenderer.invoke('agent:memoryAdd', text),
  agentMemoryDel: id => ipcRenderer.invoke('agent:memoryDel', id),
  agentRecentReplies: limit => ipcRenderer.invoke('agent:recentReplies', limit),
  agentCorrectReply: input => ipcRenderer.invoke('agent:correctReply', input),
  agentUpload: () => ipcRenderer.invoke('agent:upload'),
  agentUploadBuffer: (name, data) => ipcRenderer.invoke('agent:uploadBuffer', { name, data }),
  agentGenerateKeywords: () => ipcRenderer.invoke('agent:generateKeywords'),
  agentBatchConvs: () => ipcRenderer.invoke('agent:batchConvs'),
  agentBatchSend: p => ipcRenderer.invoke('agent:batchSend', p),
  agentBatchStop: () => ipcRenderer.invoke('agent:batchStop'),
  agentOpenKbDir: () => ipcRenderer.invoke('agent:openKbDir'),

  // 岗位池（精准投递）
  poolList: f => ipcRenderer.invoke('pool:list', f || {}),
  poolCollect: opts => ipcRenderer.send('pool:collect', opts),
  poolEval: ids => ipcRenderer.invoke('pool:eval', ids || []),
  poolGreet: id => ipcRenderer.invoke('pool:greet', id),
  poolGreetSave: (id, text) => ipcRenderer.invoke('pool:greetSave', id, text),
  poolRep: ids => ipcRenderer.invoke('pool:rep', ids || []),
  poolApply: ids => ipcRenderer.send('pool:apply', { ids: ids || [] }),
  poolJob: id => ipcRenderer.invoke('pool:job', id),
  poolFill: opts => ipcRenderer.invoke('pool:fill', opts || {}),
  poolRemove: ids => ipcRenderer.invoke('pool:remove', ids || []),

  // 版本更新
  checkUpdate: () => ipcRenderer.invoke('update:check'),  downloadUpdate: v => ipcRenderer.invoke('update:download', v),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  cancelUpdate: () => ipcRenderer.invoke('update:cancel'),
  showUpdateFile: () => ipcRenderer.invoke('update:openFile'),
  setForcing: on => ipcRenderer.send('update:forcing', !!on),

  // 事件订阅
  on: (channel, cb) => {
    const allow = ['log', 'log:append', 'state', 'run:done', 'run:error', 'pool:done', 'pool:error', 'pool:event', 'pool:notice', 'update:available', 'update:progress', 'update:noclose'];
    if (!allow.includes(channel)) return () => {};
    const fn = (e, payload) => cb(payload);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  },
});
