# Bundled Processing Library Licenses

These ZIPs are vendored copies of third-party Processing libraries. We bundle
them because upstream download URLs have broken over the years (404s, dead
hosts), and CI needs reproducible installs. Each was originally distributed by
its author under the license shown below.

If you are an author and would prefer we link rather than bundle, please open
an issue.

---

## dbusjava.zip

**dbus-java 5.2.2** - D-Bus for Java (dbus-java-core and dbus-java-transport-native-unixsocket, unmodified Maven Central jars; core renamed to dbusjava.jar for Processing's library layout).

Media keys and Bluetooth remotes on Linux (MediaKeysLinux.pde).

- Source: https://github.com/hypfvieh/dbus-java
- License: MIT

```
MIT License

Copyright (c) 2005-2006 Matthew Johnson
Copyright (c) 2017-2021 David M.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## handy.zip

**Handy** - sketchy/hand-drawn rendering aesthetic for Processing.

- Author: Jo Wood, giCentre
- Source: https://www.gicentre.net/handy
- License: GNU Lesser General Public License (LGPL) v3+

---

## minim.zip

**Minim** - audio playback, FFT, and beat detection.

- Authors: Damien Di Fede, Anderson Mills
- Source: https://github.com/ddf/Minim · http://code.compartmental.net/minim/
- Version: 2.2.2
- License: GNU Lesser General Public License (LGPL) v3 (see `minim/license.txt`)

LGPL allows redistribution, including bundled with applications, provided this
attribution and the original license file (preserved inside the zip) remain
intact.

---

## GameControlPlus.zip

**Game Control Plus** - Xbox/joystick/gamepad input.

- Author: Peter Lager (lagers.org.uk)
- Source: https://lagers.org.uk/gamecontrol/
- Version: 1.2.2
- License: zlib license (per source headers in
  `GameControlPlus/src/org/gamecontrolplus/*.java`)

zlib license excerpt:
> Permission is granted to anyone to use this software for any purpose,
> including commercial applications, and to alter it and redistribute it
> freely, subject to the following restrictions:
> 1. The origin of this software must not be misrepresented; you must not
>    claim that you wrote the original software.
> 2. Altered source versions must be plainly marked as such, and must not be
>    misrepresented as being the original software.
> 3. This notice may not be removed or altered from any source distribution.

We have not modified the library; this attribution preserves origin.

---

## peasycam.zip

**PeasyCam** - mouse-driven 3D camera control.

- Author: Jonathan Feinberg
- Source: https://github.com/jdf/peasycam · http://mrfeinberg.com/peasycam/
- Version: 302
- License: Apache License 2.0

---

## dashedlines.zip

**Dashed Lines** - dashed-stroke geometry rendering.

- Author: Jose Luis Garcia del Castillo
- Source: https://github.com/garciadelcastillo/-dashed-lines-for-processing-
- Version: 0.0.3
- License: MIT License
