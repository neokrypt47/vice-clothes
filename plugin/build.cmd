@echo off
rem Run in an empty folder: makes plugins\CustomClothes.asi there. INC has the headers of VISE's SDK, from its GitHub page.
if "%INC%"=="" echo Set INC to the folder with vise.h first. & exit /b 1
set FIND="%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
for /f "usebackq delims=" %%i in (`%FIND% -products * -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set VS=%%i
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul 2>nul
set SRC=%~dp0
if not exist plugins mkdir plugins
cl /nologo /std:c++17 /O2 /W4 /MT /EHsc /LD /I"%INC%" /I"%INC%\vise" "%SRC%CustomClothes.cpp" /Fe:plugins\CustomClothes.asi || exit /b 1
if not exist "%SRC%test_plugin.cpp" exit /b 0
cl /nologo /std:c++17 /O1 /W3 /EHsc /D_CRT_SECURE_NO_WARNINGS /I"%INC%" /I"%INC%\vise" "%SRC%test_plugin.cpp" /Fe:test_plugin.exe
