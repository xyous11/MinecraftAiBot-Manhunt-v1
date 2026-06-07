@echo off
cd /d "%~dp0"
node index.js >> bot.cmd.out.log 2>> bot.cmd.err.log
