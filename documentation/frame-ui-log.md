# Menu and overlay test log

Headless OriginalScene, 640x360, ten one-minute cycles. Synthetic key dispatch at draw start. Timings run from dispatch through drawing the overlay or completing its fade. They exclude display presentation. Routing comes from the key handlers. No second key was injected mid-fade. The scene picker polls held movement keys, so single navigation events left its cursor unchanged. Audio selection moved in both directions. The test environment reported a feature flag configuration parse warning at startup. Only the listed overlays were instrumented.

| Seconds | Draw | Action | Draws | Seconds to draw | Input routing |
|---:|---:|---|---:|---:|---|
| 1.022 | 126 | Scene picker open | 1 | 0.113 | Scene picker consumes keys |
| 6.012 | 258 | Scene down to row 0 | 1 | 0.019 | Scene picker consumes keys |
| 11.008 | 404 | Scene up to row 0 | 1 | 0.035 | Scene picker consumes keys |
| 16.007 | 587 | Scene picker close | 1 | 0.009 | No modal gate |
| 21.008 | 772 | Audio picker open | 1 | 0.306 | Synchronous refresh then modal |
| 26.015 | 917 | Audio down to row 1 | 1 | 0.021 | Audio picker consumes keys |
| 31.010 | 1073 | Audio up to row 0 | 1 | 0.017 | Audio picker consumes keys |
| 36.016 | 1224 | Audio picker close | 1 | 0.013 | No modal gate |
| 41.014 | 1384 | Help show | 1 | 0.137 | No modal gate |
| 46.000 | 1523 | Help hide | 1 | 0.006 | No modal gate |
| 51.019 | 1702 | Fade to black | 10 | 0.289 | No modal gate |
| 56.000 | 1864 | Fade restore | 12 | 0.290 | No modal gate |
| 61.022 | 2037 | Scene picker open | 1 | 0.029 | Scene picker consumes keys |
| 66.013 | 2193 | Scene down to row 0 | 1 | 0.024 | Scene picker consumes keys |
| 71.013 | 2362 | Scene up to row 0 | 1 | 0.027 | Scene picker consumes keys |
| 76.002 | 2540 | Scene picker close | 1 | 0.010 | No modal gate |
| 81.018 | 2706 | Audio picker open | 1 | 0.352 | Synchronous refresh then modal |
| 86.032 | 2884 | Audio down to row 1 | 1 | 0.020 | Audio picker consumes keys |
| 91.005 | 3068 | Audio up to row 0 | 1 | 0.016 | Audio picker consumes keys |
| 96.009 | 3232 | Audio picker close | 1 | 0.013 | No modal gate |
| 101.043 | 3376 | Help show | 1 | 0.035 | No modal gate |
| 106.034 | 3509 | Help hide | 1 | 0.009 | No modal gate |
| 111.034 | 3642 | Fade to black | 7 | 0.281 | No modal gate |
| 116.021 | 3781 | Fade restore | 12 | 0.297 | No modal gate |
| 121.002 | 3949 | Scene picker open | 1 | 0.021 | Scene picker consumes keys |
| 126.048 | 4083 | Scene down to row 0 | 1 | 0.027 | Scene picker consumes keys |
| 131.029 | 4205 | Scene up to row 0 | 1 | 0.012 | Scene picker consumes keys |
| 136.022 | 4367 | Scene picker close | 1 | 0.028 | No modal gate |
| 141.014 | 4502 | Audio picker open | 1 | 0.320 | Synchronous refresh then modal |
| 146.012 | 4688 | Audio down to row 1 | 1 | 0.011 | Audio picker consumes keys |
| 151.007 | 4893 | Audio up to row 0 | 1 | 0.029 | Audio picker consumes keys |
| 156.035 | 5100 | Audio picker close | 1 | 0.012 | No modal gate |
| 161.007 | 5299 | Help show | 1 | 0.031 | No modal gate |
| 166.016 | 5470 | Help hide | 1 | 0.024 | No modal gate |
| 171.016 | 5646 | Fade to black | 10 | 0.300 | No modal gate |
| 176.002 | 5876 | Fade restore | 19 | 0.299 | No modal gate |
| 181.009 | 6186 | Scene picker open | 1 | 0.010 | Scene picker consumes keys |
| 186.009 | 6410 | Scene down to row 0 | 1 | 0.010 | Scene picker consumes keys |
| 191.010 | 6562 | Scene up to row 0 | 1 | 0.007 | Scene picker consumes keys |
| 196.009 | 6942 | Scene picker close | 1 | 0.008 | No modal gate |
| 201.003 | 7223 | Audio picker open | 1 | 0.276 | Synchronous refresh then modal |
| 206.002 | 7495 | Audio down to row 1 | 1 | 0.008 | Audio picker consumes keys |
| 211.000 | 7779 | Audio up to row 0 | 1 | 0.008 | Audio picker consumes keys |
| 216.016 | 8065 | Audio picker close | 1 | 0.011 | No modal gate |
| 221.004 | 8369 | Help show | 1 | 0.011 | No modal gate |
| 226.012 | 8702 | Help hide | 1 | 0.017 | No modal gate |
| 231.015 | 8858 | Fade to black | 14 | 0.296 | No modal gate |
| 236.005 | 9050 | Fade restore | 6 | 0.305 | No modal gate |
| 241.022 | 9167 | Scene picker open | 1 | 0.044 | Scene picker consumes keys |
| 246.009 | 9347 | Scene down to row 0 | 1 | 0.014 | Scene picker consumes keys |
| 251.029 | 9521 | Scene up to row 0 | 1 | 0.018 | Scene picker consumes keys |
| 256.003 | 9749 | Scene picker close | 1 | 0.011 | No modal gate |
| 261.016 | 10098 | Audio picker open | 1 | 0.272 | Synchronous refresh then modal |
| 266.019 | 10325 | Audio down to row 1 | 1 | 0.012 | Audio picker consumes keys |
| 271.009 | 10547 | Audio up to row 0 | 1 | 0.014 | Audio picker consumes keys |
| 276.011 | 10740 | Audio picker close | 1 | 0.014 | No modal gate |
| 281.007 | 10962 | Help show | 1 | 0.012 | No modal gate |
| 286.014 | 11204 | Help hide | 1 | 0.009 | No modal gate |
| 291.008 | 11545 | Fade to black | 17 | 0.289 | No modal gate |
| 296.016 | 11825 | Fade restore | 16 | 0.304 | No modal gate |
| 301.001 | 12098 | Scene picker open | 1 | 0.006 | Scene picker consumes keys |
| 306.007 | 12315 | Scene down to row 0 | 1 | 0.011 | Scene picker consumes keys |
| 311.007 | 12478 | Scene up to row 0 | 1 | 0.022 | Scene picker consumes keys |
| 316.046 | 12699 | Scene picker close | 1 | 0.024 | No modal gate |
| 321.028 | 12855 | Audio picker open | 1 | 0.380 | Synchronous refresh then modal |
| 326.026 | 13075 | Audio down to row 1 | 1 | 0.016 | Audio picker consumes keys |
| 331.030 | 13242 | Audio up to row 0 | 1 | 0.018 | Audio picker consumes keys |
| 336.016 | 13459 | Audio picker close | 1 | 0.020 | No modal gate |
| 341.008 | 13769 | Help show | 1 | 0.013 | No modal gate |
| 346.016 | 13988 | Help hide | 1 | 0.009 | No modal gate |
| 351.013 | 14239 | Fade to black | 16 | 0.303 | No modal gate |
| 356.010 | 14489 | Fade restore | 14 | 0.304 | No modal gate |
| 361.002 | 14732 | Scene picker open | 1 | 0.010 | Scene picker consumes keys |
| 366.007 | 15005 | Scene down to row 0 | 1 | 0.006 | Scene picker consumes keys |
| 371.008 | 15299 | Scene up to row 0 | 1 | 0.009 | Scene picker consumes keys |
| 376.040 | 15543 | Scene picker close | 1 | 0.034 | No modal gate |
| 381.018 | 15769 | Audio picker open | 1 | 0.312 | Synchronous refresh then modal |
| 386.022 | 15955 | Audio down to row 1 | 1 | 0.037 | Audio picker consumes keys |
| 391.013 | 16193 | Audio up to row 0 | 1 | 0.009 | Audio picker consumes keys |
| 396.043 | 16454 | Audio picker close | 1 | 0.013 | No modal gate |
| 401.012 | 16727 | Help show | 1 | 0.019 | No modal gate |
| 406.005 | 16916 | Help hide | 1 | 0.009 | No modal gate |
| 411.006 | 17240 | Fade to black | 20 | 0.306 | No modal gate |
| 416.026 | 17430 | Fade restore | 11 | 0.295 | No modal gate |
| 421.002 | 17585 | Scene picker open | 1 | 0.024 | Scene picker consumes keys |
| 426.006 | 17716 | Scene down to row 0 | 1 | 0.014 | Scene picker consumes keys |
| 431.008 | 17875 | Scene up to row 0 | 1 | 0.009 | Scene picker consumes keys |
| 436.030 | 18064 | Scene picker close | 1 | 0.010 | No modal gate |
| 441.010 | 18245 | Audio picker open | 1 | 0.347 | Synchronous refresh then modal |
| 446.006 | 18416 | Audio down to row 1 | 1 | 0.009 | Audio picker consumes keys |
| 451.006 | 18585 | Audio up to row 0 | 1 | 0.017 | Audio picker consumes keys |
| 456.036 | 18765 | Audio picker close | 1 | 0.030 | No modal gate |
| 461.000 | 19001 | Help show | 1 | 0.017 | No modal gate |
| 466.011 | 19212 | Help hide | 1 | 0.023 | No modal gate |
| 471.004 | 19562 | Fade to black | 33 | 0.314 | No modal gate |
| 476.005 | 20052 | Fade restore | 30 | 0.312 | No modal gate |
| 481.022 | 20579 | Scene picker open | 1 | 0.010 | Scene picker consumes keys |
| 486.002 | 21029 | Scene down to row 0 | 1 | 0.005 | Scene picker consumes keys |
| 491.001 | 21482 | Scene up to row 0 | 1 | 0.005 | Scene picker consumes keys |
| 496.002 | 21906 | Scene picker close | 1 | 0.005 | No modal gate |
| 501.023 | 22425 | Audio picker open | 1 | 0.232 | Synchronous refresh then modal |
| 506.002 | 22847 | Audio down to row 1 | 1 | 0.014 | Audio picker consumes keys |
| 511.004 | 23269 | Audio up to row 0 | 1 | 0.005 | Audio picker consumes keys |
| 516.003 | 23717 | Audio picker close | 1 | 0.005 | No modal gate |
| 521.008 | 24237 | Help show | 1 | 0.005 | No modal gate |
| 526.005 | 24662 | Help hide | 1 | 0.004 | No modal gate |
| 531.010 | 25141 | Fade to black | 29 | 0.298 | No modal gate |
| 536.005 | 25641 | Fade restore | 31 | 0.300 | No modal gate |
| 541.006 | 26147 | Scene picker open | 1 | 0.007 | Scene picker consumes keys |
| 546.000 | 26598 | Scene down to row 0 | 1 | 0.008 | Scene picker consumes keys |
| 551.002 | 27021 | Scene up to row 0 | 1 | 0.006 | Scene picker consumes keys |
| 556.000 | 27463 | Scene picker close | 1 | 0.004 | No modal gate |
| 561.002 | 27949 | Audio picker open | 1 | 0.238 | Synchronous refresh then modal |
| 566.003 | 28376 | Audio down to row 1 | 1 | 0.004 | Audio picker consumes keys |
| 571.008 | 28807 | Audio up to row 0 | 1 | 0.007 | Audio picker consumes keys |
| 576.000 | 29263 | Audio picker close | 1 | 0.018 | No modal gate |
| 581.001 | 29771 | Help show | 1 | 0.007 | No modal gate |
| 586.007 | 30218 | Help hide | 1 | 0.005 | No modal gate |
| 591.000 | 30786 | Fade to black | 48 | 0.299 | No modal gate |
| 596.001 | 31423 | Fade restore | 42 | 0.302 | No modal gate |

120 actions. Audio picker open median 309.0 ms, range 232 to 380 ms. Both pickers and help switched in one draw. Only blackout and restore faded.
Completed at 600008 ms.
