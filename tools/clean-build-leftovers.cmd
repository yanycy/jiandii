@echo off
chcp 65001 >nul
rem 清理打包残留：_eb_dist（Electron 解包旧输出）与 _build/dist/installer/win-unpacked（未压缩中间产物）
rem 用法：关闭 WorkBuddy / 简递后双击运行，或重启后运行一次。
setlocal
cd /d "%~dp0.."

echo [1/2] 删除 _eb_dist ...
if exist "_eb_dist" (
  rd /s /q "_eb_dist" 2>nul
  if exist "_eb_dist" (echo    FAILED - 仍被进程占用，请先关闭 WorkBuddy 后重试) else (echo    OK)
) else (
  echo    已不存在
)

echo [2/2] 删除 win-unpacked ...
if exist "_build\dist\installer\win-unpacked" (
  rd /s /q "_build\dist\installer\win-unpacked" 2>nul
  if exist "_build\dist\installer\win-unpacked" (echo    FAILED) else (echo    OK)
) else (
  echo    已不存在
)

echo.
echo 完成。
pause
